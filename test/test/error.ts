// biome-ignore lint/suspicious/noTsIgnore: is a Test file
// @ts-ignore
import "../helpers/localtest";
import { setTimeout } from "node:timers/promises";
import { Signer } from "@fgiova/aws-signature";
import type { Message } from "@fgiova/mini-sqs-client";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
import { before, teardown, test } from "tap";
import { SQSConsumer } from "../../src/index";

const queueARN = "arn:aws:sqs:eu-central-1:000000000000:test-queue-errors";
let signer: Signer;
before(() => {
	signer = new Signer();
});
teardown(async () => {
	await signer.destroy();
});

test("sqs-consumer class Errors", { only: true }, async (t) => {
	await t.test("Handler Time Out Error on constructor", async (t) => {
		const sqs = new FakeSQSClient();
		const messageToSend = {
			MessageBody: "Hello World!",
		};

		await sqs.sendMessage(queueARN, messageToSend);
		let onHandlerTimeout: (message: Message) => Promise<boolean>;
		const timeoutErrorMessage = new Promise<Message>((resolve, _reject) => {
			onHandlerTimeout = async (message: Message) => {
				// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
				await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
				resolve(message);
				return true;
			};
		});

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				await setTimeout(5_000);
				return { success: true };
			},
			handlerOptions: {
				executionTimeout: 1000,
			},
			clientOptions: { sqsClient: sqs },
			hooks: {
				// @ts-expect-error
				onHandlerTimeout,
			},
		});

		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await t.resolves(timeoutErrorMessage);
		t.same((await timeoutErrorMessage).Body, messageToSend.MessageBody);
	});
	await t.test("Add Handler Time Out Error", async (t) => {
		const sqs = new FakeSQSClient();
		const messageToSend = {
			MessageBody: "Hello World!",
		};

		await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				await setTimeout(5_000);
				return { success: true };
			},
			handlerOptions: {
				executionTimeout: 1000,
			},
			clientOptions: { sqsClient: sqs },
		});
		const timeoutErrorMessage = new Promise<Message>((resolve, _reject) => {
			consumer.addHook("onHandlerTimeout", async (message: Message) => {
				// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
				await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
				resolve(message);
				return true;
			});
		});
		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await t.resolves(timeoutErrorMessage);
		t.same((await timeoutErrorMessage).Body, messageToSend.MessageBody);
	});

	await t.test("Add Handler Error", async (t) => {
		const sqs = new FakeSQSClient();
		const messageToSend = {
			MessageBody: "Hello World!",
		};

		await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				throw new Error("test");
			},
			handlerOptions: {
				executionTimeout: 1000,
			},
			clientOptions: { sqsClient: sqs },
		});
		const errorMessage = new Promise<Message>((resolve, _reject) => {
			consumer.addHook("onHandlerError", async (message: Message) => {
				// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
				await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
				resolve(message);
				return true;
			});
		});
		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await t.resolves(errorMessage);
		t.same((await errorMessage).Body, messageToSend.MessageBody);
	});

	await t.test("SQS Error", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			autostart: false,
			handler: async () => {
				return { success: true };
			},
			handlerOptions: {
				executionTimeout: 1000,
			},
			clientOptions: {
				signer,
			},
		});
		const errorMessage = new Promise<string>((resolve, _reject) => {
			consumer.addHook("onSQSError", async (error: Error) => {
				try {
					resolve(JSON.parse(error.message).message);
				} catch (_e) {
					resolve(error.message);
				}

				return;
			});
		});
		t.teardown(async () => {
			await consumer.stop();
		});
		await consumer.start();
		await t.resolves(errorMessage);
		t.same(
			await errorMessage,
			"The security token included in the request is invalid.",
		);
	});

	await t.test("SQS Error from the client", async (t) => {
		const sqs = new FakeSQSClient();
		sqs.failNext("receiveMessage", new Error("receive-failure"));

		const consumer = new SQSConsumer({
			queueARN,
			autostart: false,
			handler: async () => {
				return { success: true };
			},
			clientOptions: { sqsClient: sqs },
		});
		const sqsError = new Promise<Error>((resolve) => {
			consumer.addHook("onSQSError", async (error: Error) => {
				resolve(error);
			});
		});
		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await consumer.start();
		t.equal((await sqsError).message, "receive-failure");
	});

	await t.test("Missing ARN", async (t) => {
		t.throws(() => {
			new SQSConsumer({
				// @ts-expect-error
				queueARN: undefined,
				handler: async () => {
					return true;
				},
			});
		}, "queueARN is required");
	});
	await t.test("Missing Handler", async (t) => {
		t.throws(() => {
			new SQSConsumer({
				queueARN,
				// @ts-expect-error
				handler: undefined,
			});
		}, "handler is required and must be a function");
	});
	await t.test("Handler not a function", async (t) => {
		t.throws(() => {
			new SQSConsumer({
				queueARN,
				// biome-ignore lint/suspicious/noExplicitAny: type is not important here
				handler: "foo" as any,
			});
		}, "handler is required and must be a function");
	});
	await t.test("Hook is not a function", async (t) => {
		t.throws(() => {
			new SQSConsumer({
				queueARN,
				handler: async () => {
					return true;
				},
				hooks: {
					// biome-ignore lint/suspicious/noExplicitAny: type is not important here
					onMessage: "foo" as any,
				},
			});
		}, "onMessage must be a function");
	});

	await t.test("Not start a started consumer", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
			clientOptions: { sqsClient: new FakeSQSClient() },
			consumerOptions: {
				waitTimeSeconds: 1,
			},
		});

		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await t.rejects(consumer.start(), "Consumer is already running");
	});
	await t.test("Not start a destroyed consumer", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
			clientOptions: { sqsClient: new FakeSQSClient() },
			consumerOptions: {
				waitTimeSeconds: 1,
			},
		});

		await consumer.stop(true, { abort: true });
		await t.rejects(consumer.start(), "Consumer is destroyed");
	});
	await t.test(
		"No unhandled rejection when handler throws after timeout",
		async (t) => {
			const sqs = new FakeSQSClient();
			const messageToSend = {
				MessageBody: "Hello World!",
			};
			await sqs.sendMessage(queueARN, messageToSend);

			const unhandled: unknown[] = [];
			const onUnhandled = (reason: unknown) => {
				unhandled.push(reason);
			};
			process.on("unhandledRejection", onUnhandled);

			const consumer = new SQSConsumer({
				queueARN,
				handler: async () => {
					await setTimeout(800);
					throw new Error("late-throw-after-timeout");
				},
				handlerOptions: {
					executionTimeout: 200,
				},
				clientOptions: { sqsClient: sqs },
				consumerOptions: {
					waitTimeSeconds: 1,
				},
			});
			const timeoutSeen = new Promise<Message>((resolve) => {
				consumer.addHook("onHandlerTimeout", async (message: Message) => {
					// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
					await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
					resolve(message);
					return true;
				});
			});

			t.teardown(async () => {
				await consumer.stop(true, { abort: true });
				process.removeListener("unhandledRejection", onUnhandled);
			});

			await timeoutSeen;
			// Wait past the handler's late-throw moment (handler sleeps 800ms,
			// timeout fires at 200ms — give the late throw time to surface).
			await setTimeout(1500);
			t.equal(
				unhandled.length,
				0,
				"late handler rejection must not surface as unhandledRejection",
			);
		},
	);

	await t.test(
		"stop resolves when serial deleteMessageBatch fails mid-batch",
		async (t) => {
			const sqs = new FakeSQSClient();
			await sqs.sendMessageBatch(queueARN, [
				{ Id: "a", MessageBody: "a" },
				{ Id: "b", MessageBody: "b" },
				{ Id: "c", MessageBody: "c" },
			]);
			sqs.failNext("deleteMessageBatch", new Error("delete-failure"));
			const consumer = new SQSConsumer({
				queueARN,
				autostart: false,
				handler: async () => ({ success: true }),
				handlerOptions: { parallelExecution: false },
				clientOptions: { sqsClient: sqs },
				consumerOptions: { waitTimeSeconds: 1 },
			});
			const sqsError = new Promise<void>((resolve) => {
				consumer.addHook("onSQSError", () => resolve());
			});
			t.teardown(async () => {
				await sqs.destroy();
			});
			await consumer.start();
			await sqsError;
			const outcome = await Promise.race([
				consumer.stop().then(() => "stopped"),
				setTimeout(5_000, "hang"),
			]);
			t.equal(outcome, "stopped");
		},
	);

	await t.test("start during pending stop is rejected", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			autostart: false,
			handler: async () => ({ success: true }),
			clientOptions: { sqsClient: new FakeSQSClient() },
			consumerOptions: { waitTimeSeconds: 1 },
		});
		await consumer.start();
		const stopping = consumer.stop();
		await t.rejects(consumer.start(), { message: "Consumer is stopping" });
		await stopping;
		await consumer.start();
		t.equal(consumer.isRunning, true);
		await consumer.stop(true);
	});

	await t.test("Not stop a not running consumer", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			autostart: false,
			handler: async () => {
				return { success: true };
			},
			clientOptions: { sqsClient: new FakeSQSClient() },
			consumerOptions: {
				waitTimeSeconds: 1,
			},
		});
		await t.rejects(consumer.stop(), "Consumer is not running");
	});
});
