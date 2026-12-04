// biome-ignore lint/suspicious/noTsIgnore: is a Test file
// @ts-ignore
import "../helpers/localtest";
import { clearInterval } from "node:timers";
import { setTimeout } from "node:timers/promises";
import { Signer, SignerSingleton } from "@fgiova/aws-signature";
import { type Message, MiniSQSClient } from "@fgiova/mini-sqs-client";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
import { teardown, test } from "tap";
import { SQSConsumer } from "../../src/index";
// biome-ignore lint/suspicious/noTsIgnore: is a Test file
// @ts-ignore
import { backends } from "../helpers/backends";
// biome-ignore lint/suspicious/noTsIgnore: is a Test file
// @ts-ignore
import { sqsPurge } from "../helpers/sqsMessage";

const queueARN = "arn:aws:sqs:eu-central-1:000000000000:test-queue";

teardown(async () => {
	await SignerSingleton.getSigner().destroy();
});

test("sqs-consumer class", { only: true }, async (t) => {
	await t.test(
		"simple get message from queue handler return a void response",
		async (t) => {
			const sqs = new FakeSQSClient();

			// biome-ignore lint/suspicious/noExplicitAny: type is not important here
			let handler: (message: Message) => Promise<any>;
			const messageToSend = {
				MessageBody: "Hello World!",
			};
			const message = new Promise((resolve) => {
				handler = async (message: Message) => {
					resolve(message.Body);
				};
			});

			await sqs.sendMessage(queueARN, messageToSend);

			const consumer = new SQSConsumer({
				queueARN,
				// @ts-expect-error
				handler,
				autostart: false,
				clientOptions: { sqsClient: sqs },
			});
			t.teardown(async () => {
				await consumer.stop(true, { abort: true });
			});
			await consumer.start();
			await t.resolves(message);
			t.same(await message, messageToSend.MessageBody);
		},
	);

	await t.test("simple get message from queue - no timeout", async (t) => {
		const sqs = new FakeSQSClient();

		// biome-ignore lint/suspicious/noExplicitAny: type is not important here
		let handler: (message: Message) => Promise<any>;
		const messageToSend = {
			MessageBody: "Hello World!",
		};
		const message = new Promise((resolve) => {
			handler = async (message: Message) => {
				resolve(message.Body);
				return { success: true };
			};
		});

		await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			// @ts-expect-error
			handler,
			autostart: false,
			handlerOptions: {
				executionTimeout: 0,
			},
			consumerOptions: {
				waitTimeSeconds: 1,
			},
			clientOptions: { sqsClient: sqs },
		});
		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await consumer.start();
		await t.resolves(message);
		t.same(await message, messageToSend.MessageBody);
	});

	await t.test("simple get messages from queue serial handling", async (t) => {
		const sqs = new FakeSQSClient();

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messages: Message[] = [];
		await sqs.sendMessage(queueARN, messageToSend);
		await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async (message: Message) => {
				messages.push(message);
			},
			consumerOptions: {
				waitTimeSeconds: 1,
			},
			handlerOptions: {
				parallelExecution: false,
			},
			clientOptions: { sqsClient: sqs },
		});
		t.teardown(async () => {
			await consumer.stop(true, { abort: true });
		});
		await sqs.waitUntilDrained(queueARN, { timeout: 5_000 });
		t.equal(messages.length, 2);
		t.same(messages[0].Body, messageToSend.MessageBody);
	});

	await t.test("isRunning getter", async (t) => {
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
			autostart: false,
			clientOptions: { sqsClient: new FakeSQSClient() },
			consumerOptions: {
				waitTimeSeconds: 1,
			},
		});
		t.equal(consumer.isRunning, false);
		await consumer.start();
		t.equal(consumer.isRunning, true);
		await consumer.stop(true, { abort: true });
		t.equal(consumer.isRunning, false);
	});

	await t.test(
		"simple get message from queue - destroy signer on shutdown",
		async (t) => {
			const client = new MiniSQSClient(
				"eu-central-1",
				process.env.LOCALSTACK_ENDPOINT,
			);

			// biome-ignore lint/suspicious/noExplicitAny: any is ok
			let handler: (message: Message) => Promise<any>;
			const messageToSend = {
				MessageBody: "Hello World!",
			};
			const message = new Promise((resolve) => {
				handler = async (message: Message) => {
					resolve(message.Body);
					return { success: true };
				};
			});

			await client.sendMessage(queueARN, messageToSend);

			const consumer = new SQSConsumer({
				queueARN,
				// @ts-expect-error
				handler,
				autostart: false,
				clientOptions: {
					endpoint: process.env.LOCALSTACK_ENDPOINT,
					signer: new Signer(),
				},
			});
			t.teardown(async () => {
				await consumer.stop(true);
				await sqsPurge(queueARN);
				await client.destroy(false);
			});
			await consumer.start();
			await t.resolves(message);
			t.same(await message, messageToSend.MessageBody);
		},
	);

	for (const backend of backends) {
		await t.test(`${backend.name} backend`, async (t) => {
			t.beforeEach(async (t) => {
				t.context = backend.create(queueARN);
			});
			t.afterEach(async (t) => {
				await t.context.cleanup();
			});

			await t.test("simple get message from queue", async (t) => {
				const { sqs } = t.context;

				// biome-ignore lint/suspicious/noExplicitAny: type is not important here
				let handler: (message: Message) => Promise<any>;
				const messageToSend = {
					MessageBody: "Hello World!",
				};
				const message = new Promise((resolve) => {
					handler = async (message: Message) => {
						resolve(message.Body);
						return { success: true };
					};
				});

				await sqs.sendMessage(queueARN, messageToSend);

				const consumer = new SQSConsumer({
					queueARN,
					// @ts-expect-error
					handler,
					autostart: false,
					clientOptions: { sqsClient: sqs },
				});
				t.teardown(async () => {
					await consumer.stop();
				});
				await consumer.start();
				await t.resolves(message);
				t.same(await message, messageToSend.MessageBody);
			});

			await t.test(
				"simple get message from queue - no extended visbility",
				async (t) => {
					const { sqs } = t.context;

					// biome-ignore lint/suspicious/noExplicitAny: any is ok
					let handler: (message: Message) => Promise<any>;
					const messageToSend = {
						MessageBody: "Hello World!",
					};
					const message = new Promise((resolve) => {
						handler = async (message: Message) => {
							resolve(message.Body);
							return { success: true };
						};
					});

					await sqs.sendMessage(queueARN, messageToSend);

					const consumer = new SQSConsumer({
						queueARN,
						// @ts-expect-error
						handler,
						autostart: false,
						handlerOptions: {
							extendVisibilityTimeout: false,
						},
						consumerOptions: {
							waitTimeSeconds: 1,
						},
						clientOptions: { sqsClient: sqs },
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await t.resolves(message);
					t.same(await message, messageToSend.MessageBody);
				},
			);

			await t.test("simple get messages from queue", async (t) => {
				const { sqs } = t.context;

				const messageToSend = {
					MessageBody: "Hello World!",
				};

				const messages: Message[] = [];

				await sqs.sendMessage(queueARN, messageToSend);
				await sqs.sendMessage(queueARN, messageToSend);

				const consumer = new SQSConsumer({
					queueARN,
					handler: async (message: Message) => {
						messages.push(message);
					},
					clientOptions: { sqsClient: sqs },
					consumerOptions: {
						waitTimeSeconds: 1,
					},
				});
				t.teardown(async () => {
					await consumer.stop();
				});
				await new Promise((resolve) => {
					const interval = setInterval(() => {
						if (messages.length === 2) {
							resolve(undefined);
							clearInterval(interval);
						}
					}, 300);
				});
				t.same(messages[0].Body, messageToSend.MessageBody);
			});

			await t.test("simple get message from queue - haTimeout", async (t) => {
				const { sqs } = t.context;

				// biome-ignore lint/suspicious/noExplicitAny: any is ok
				let handler: (message: Message) => Promise<any>;
				const messageToSend = {
					MessageBody: "Hello World!",
				};
				const message = new Promise((resolve) => {
					handler = async (message: Message) => {
						await setTimeout(3_000);
						resolve(message.Body);
						return { success: true };
					};
				});

				await sqs.sendMessage(queueARN, messageToSend);

				const consumer = new SQSConsumer({
					queueARN,
					// @ts-expect-error
					handler,
					autostart: false,
					handlerOptions: {
						executionTimeout: 30_000,
						extendVisibilityTimeout: true,
					},
					consumerOptions: {
						visibilityTimeout: 1,
						waitTimeSeconds: 1,
					},
					clientOptions: { sqsClient: sqs },
				});
				t.teardown(async () => {
					await consumer.stop();
				});
				await consumer.start();
				await t.resolves(message);
				t.same(await message, messageToSend.MessageBody);
			});

			await t.test(
				"visibility extension fires before the timeout expires",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, { MessageBody: "extend" });
					let extendCalls = 0;
					const originalExtend = sqs.changeMessageVisibilityBatch.bind(sqs);
					sqs.changeMessageVisibilityBatch = async (arn, receipts, vt) => {
						extendCalls++;
						return originalExtend(arn, receipts, vt);
					};
					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							await setTimeout(1_500);
						},
						autostart: false,
						consumerOptions: { visibilityTimeout: 2, waitTimeSeconds: 1 },
						clientOptions: { sqsClient: sqs },
					});
					let callsDuringHandler = -1;
					const done = new Promise<void>((resolve) => {
						consumer.addHook("onHandlerSuccess", (message) => {
							callsDuringHandler = extendCalls;
							resolve();
							return message;
						});
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await done;
					t.ok(callsDuringHandler >= 1);
				},
			);

			await t.test(
				"no visibility extension when visibilityTimeout is 0",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, { MessageBody: "zero" });
					let extendCalls = 0;
					sqs.changeMessageVisibilityBatch = async () => {
						extendCalls++;
						return true;
					};
					const done = new Promise<void>((resolve) => {
						sqs.deleteMessageBatch = async () => {
							resolve();
							return true;
						};
					});
					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							await setTimeout(200);
						},
						autostart: false,
						consumerOptions: { visibilityTimeout: 0, waitTimeSeconds: 1 },
						clientOptions: { sqsClient: sqs },
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await done;
					t.equal(extendCalls, 0);
				},
			);

			await t.test(
				"serial visibility extension skips already processed messages",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessageBatch(queueARN, [
						{ Id: "a", MessageBody: "a" },
						{ Id: "b", MessageBody: "b" },
					]);
					const deleted = new Set<string>();
					const staleExtensions: string[] = [];
					const originalDelete = sqs.deleteMessageBatch.bind(sqs);
					const originalExtend = sqs.changeMessageVisibilityBatch.bind(sqs);
					sqs.changeMessageVisibilityBatch = async (arn, receipts, vt) => {
						staleExtensions.push(...receipts.filter((r) => deleted.has(r)));
						return originalExtend(arn, receipts, vt);
					};
					let handled = 0;
					const bothHandled = new Promise<void>((resolve) => {
						sqs.deleteMessageBatch = async (arn, receipts) => {
							for (const r of receipts) deleted.add(r);
							const res = await originalDelete(arn, receipts);
							if (++handled === 2) resolve();
							return res;
						};
					});
					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							await setTimeout(1_500);
						},
						autostart: false,
						handlerOptions: { parallelExecution: false },
						consumerOptions: { visibilityTimeout: 1, waitTimeSeconds: 1 },
						clientOptions: { sqsClient: sqs },
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await bothHandled;
					t.same(staleExtensions, []);
				},
			);

			await t.test(
				"simple get message from queue after empty get",
				async (t) => {
					const { sqs } = t.context;

					// biome-ignore lint/suspicious/noExplicitAny: type is not important here
					let handler: (message: Message) => Promise<any>;
					const messageToSend = {
						MessageBody: "Hello World!",
					};
					const message = new Promise((resolve) => {
						handler = async (message: Message) => {
							resolve(message.Body);
							return { success: true };
						};
					});

					const consumer = new SQSConsumer({
						queueARN,
						// @ts-expect-error
						handler,
						autostart: false,
						clientOptions: { sqsClient: sqs },
						consumerOptions: {
							waitTimeSeconds: 1,
						},
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await setTimeout(2_000);
					await sqs.sendMessage(queueARN, messageToSend);
					await t.resolves(message);
					t.same(await message, messageToSend.MessageBody);
				},
			);

			await t.test(
				"simple get message from queue - deleteMessage false",
				async (t) => {
					const { sqs } = t.context;
					const messageToSend = {
						MessageBody: "Hello World!",
					};
					await sqs.sendMessage(queueARN, messageToSend);

					// biome-ignore lint/suspicious/noExplicitAny: type is not important here
					let handler: (message: Message) => Promise<any>;
					const message = new Promise((resolve) => {
						handler = async (message: Message) => {
							resolve(message.Body);
							return { success: true };
						};
					});

					const consumer = new SQSConsumer({
						queueARN,
						// @ts-expect-error
						handler,
						autostart: false,
						handlerOptions: {
							deleteMessage: false,
						},
						consumerOptions: {
							waitTimeSeconds: 1,
						},
						clientOptions: { sqsClient: sqs },
					});
					t.teardown(async () => {
						await consumer.stop();
					});
					await consumer.start();
					await t.resolves(message);
					t.same(await message, messageToSend.MessageBody);
				},
			);

			await t.test(
				"serial get messages from queue with handler error",
				async (t) => {
					const { sqs } = t.context;
					const messageToSend = {
						MessageBody: "Hello World!",
					};
					await sqs.sendMessage(queueARN, messageToSend);

					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							throw new Error("serial-error-test");
						},
						handlerOptions: {
							parallelExecution: false,
							executionTimeout: 5_000,
						},
						consumerOptions: {
							waitTimeSeconds: 1,
						},
						clientOptions: { sqsClient: sqs },
					});

					const errorMessage = new Promise<Message>((resolve) => {
						consumer.addHook("onHandlerError", async (message: Message) => {
							// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
							await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
							resolve(message);
							return true;
						});
					});

					t.teardown(async () => {
						await consumer.stop();
					});

					await t.resolves(errorMessage);
					t.same((await errorMessage).Body, messageToSend.MessageBody);
				},
			);

			await t.test(
				"errorDelayBackoff receives ApproximateReceiveCount and delays redelivery",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, { MessageBody: "backoff" });

					const attempts: number[] = [];
					const receivedAt: number[] = [];
					let done: () => void;
					const completed = new Promise<void>((resolve) => {
						done = resolve;
					});

					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							receivedAt.push(Date.now());
							if (receivedAt.length === 1)
								throw new Error("first attempt fails");
							done();
						},
						consumerOptions: {
							waitTimeSeconds: 1,
							errorDelayBackoff: (attempt, message) => {
								t.equal(message.Body, "backoff");
								attempts.push(attempt);
								return attempt * 2;
							},
						},
						clientOptions: { sqsClient: sqs },
					});
					t.teardown(async () => {
						await consumer.stop();
					});

					await completed;
					t.same(attempts, [1]);
					t.ok(receivedAt[1] - receivedAt[0] >= 1_500);
				},
			);

			await t.test(
				"errorDelayBackoff throwing falls back to errorDelaySeconds",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, { MessageBody: "backoff-throws" });

					let calls = 0;
					let done: () => void;
					const completed = new Promise<void>((resolve) => {
						done = resolve;
					});

					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							if (++calls === 1) throw new Error("first attempt fails");
							done();
						},
						consumerOptions: {
							waitTimeSeconds: 1,
							errorDelayBackoff: () => {
								throw new Error("backoff-error");
							},
						},
						clientOptions: { sqsClient: sqs },
					});
					const sqsError = new Promise<[Error, Message | undefined]>(
						(resolve) => {
							consumer.addHook(
								"onSQSError",
								async (error: Error, message?: Message) => {
									resolve([error, message]);
								},
							);
						},
					);
					t.teardown(async () => {
						await consumer.stop();
					});

					const [error, errorMessage] = await sqsError;
					t.equal(error.message, "backoff-error");
					t.equal(errorMessage?.Body, "backoff-throws");
					await completed;
					t.equal(calls, 2);
				},
			);

			await t.test("errorDelaySeconds delays redelivery", async (t) => {
				const { sqs } = t.context;
				await sqs.sendMessage(queueARN, { MessageBody: "fixed-delay" });

				const receivedAt: number[] = [];
				let done: () => void;
				const completed = new Promise<void>((resolve) => {
					done = resolve;
				});

				const consumer = new SQSConsumer({
					queueARN,
					handler: async (message: Message) => {
						receivedAt.push(Date.now());
						if (receivedAt.length === 1) throw new Error("first attempt fails");
						t.notOk(message.Attributes?.ApproximateReceiveCount);
						done();
					},
					consumerOptions: {
						waitTimeSeconds: 1,
						errorDelaySeconds: 2,
					},
					clientOptions: { sqsClient: sqs },
				});
				t.teardown(async () => {
					await consumer.stop();
				});

				await completed;
				t.ok(receivedAt[1] - receivedAt[0] >= 1_500);
			});

			await t.test(
				"maxReceiveCount number deletes the message when the hook does not return false",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, {
						MessageBody: "max-receive-delete",
					});

					let calls = 0;
					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							calls++;
							throw new Error("always fails");
						},
						consumerOptions: {
							waitTimeSeconds: 1,
							maxReceiveCount: 2,
						},
						clientOptions: { sqsClient: sqs },
					});
					const exceeded = new Promise<[Message, number]>((resolve) => {
						consumer.addHook(
							"onMaxReceiveCountExceeded",
							async (message: Message, count: number) => {
								resolve([message, count]);
							},
						);
					});

					const [message, count] = await exceeded;
					await consumer.stop();
					t.equal(message.Body, "max-receive-delete");
					t.equal(count, 2);
					t.equal(calls, 2);
					const left = await sqs.receiveMessage(queueARN, {
						WaitTimeSeconds: 1,
					});
					t.notOk(left.Messages?.length);
				},
			);

			await t.test(
				"maxReceiveCount function keeps the message when the hook returns false",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, { MessageBody: "max-receive-keep" });

					const attempts: number[] = [];
					const exceededCounts: number[] = [];
					let calls = 0;
					let done: () => void;
					const completed = new Promise<void>((resolve) => {
						done = resolve;
					});

					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							if (++calls < 3) throw new Error("fails twice");
							done();
						},
						consumerOptions: {
							waitTimeSeconds: 1,
							maxReceiveCount: (attempt, message) => {
								t.equal(message.Body, "max-receive-keep");
								attempts.push(attempt);
								return 2;
							},
						},
						clientOptions: { sqsClient: sqs },
					});
					consumer.addHook(
						"onMaxReceiveCountExceeded",
						async (_message: Message, count: number) => {
							exceededCounts.push(count);
							return false;
						},
					);
					t.teardown(async () => {
						await consumer.stop();
					});

					await completed;
					t.same(attempts, [1, 2]);
					t.same(exceededCounts, [2]);
					t.equal(calls, 3);
				},
			);

			await t.test(
				"maxReceiveCount throwing reports onSQSError and releases the message",
				async (t) => {
					const { sqs } = t.context;
					await sqs.sendMessage(queueARN, {
						MessageBody: "max-receive-throws",
					});

					let calls = 0;
					let done: () => void;
					const completed = new Promise<void>((resolve) => {
						done = resolve;
					});

					const consumer = new SQSConsumer({
						queueARN,
						handler: async () => {
							if (++calls === 1) throw new Error("first attempt fails");
							done();
						},
						consumerOptions: {
							waitTimeSeconds: 1,
							maxReceiveCount: () => {
								throw new Error("max-receive-error");
							},
						},
						clientOptions: { sqsClient: sqs },
					});
					const sqsError = new Promise<[Error, Message | undefined]>(
						(resolve) => {
							consumer.addHook(
								"onSQSError",
								async (error: Error, message?: Message) => {
									resolve([error, message]);
								},
							);
						},
					);
					t.teardown(async () => {
						await consumer.stop();
					});

					const [error, errorMessage] = await sqsError;
					t.equal(error.message, "max-receive-error");
					t.equal(errorMessage?.Body, "max-receive-throws");
					await completed;
					t.equal(calls, 2);
				},
			);
		});
	}
});
