import { setTimeout } from "node:timers/promises";
import type { Message } from "@fgiova/mini-sqs-client";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
import { test } from "tap";
import { SQSConsumer } from "../../src";
import type { HookName } from "../../src/hooks";

const queueARN = "arn:aws:sqs:eu-central-1:000000000000:test-queue-hooks";

test("sqs-consumer hooks", { only: true }, async (t) => {
	t.beforeEach(async (t) => {
		t.context = {
			sqs: new FakeSQSClient(),
		};
	});
	t.afterEach(async (t) => {
		await t.context.sqs.destroy();
	});

	t.test("onPoll hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagesPromise = new Promise<Message[]>((resolve) => {
			consumer.addHook("onPoll", async (messages: Message[]) => {
				resolve(messages);
				return messages;
			});
		});
		await consumer.start();
		await t.resolves(messagesPromise);
		const messages = await messagesPromise;
		t.same(messages[0].Body, messageToSend.MessageBody);
		t.same(messages[0].MD5OfBody, messageSent.MD5OfMessageBody);
		t.equal(messages.length, 1);
	});

	t.test("onMessage hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<Message>((resolve) => {
			consumer.addHook("onMessage", async (message: Message) => {
				resolve(message);
				return message;
			});
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.Body, messageToSend.MessageBody);
		t.same(message.MD5OfBody, messageSent.MD5OfMessageBody);
	});

	t.test("onHandlerSuccess hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<Message>((resolve) => {
			consumer.addHook("onHandlerSuccess", async (message: Message) => {
				resolve(message);
				return message;
			});
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.Body, messageToSend.MessageBody);
		t.same(message.MD5OfBody, messageSent.MD5OfMessageBody);
	});

	t.test("onHandlerTimeout hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				await setTimeout(2_000);
				return { success: true };
			},
			autostart: false,
			handlerOptions: {
				executionTimeout: 1_000,
			},
			consumerOptions: {
				waitTimeSeconds: 1,
			},
			clientOptions: { sqsClient: sqs },
		});
		t.teardown(async () => {
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<Message>((resolve) => {
			consumer.addHook("onHandlerTimeout", async (message: Message) => {
				resolve(message);
				return message;
			});
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.Body, messageToSend.MessageBody);
		t.same(message.MD5OfBody, messageSent.MD5OfMessageBody);
	});

	t.test("onHandlerError hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				throw new Error("test");
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<{ message: Message; error: Error }>(
			(resolve) => {
				consumer.addHook(
					"onHandlerError",
					async (message: Message, error: Error) => {
						resolve({
							message,
							error,
						});
						return message;
					},
				);
			},
		);
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.message.Body, messageToSend.MessageBody);
		t.same(message.message.MD5OfBody, messageSent.MD5OfMessageBody);
		t.same(message.error.message, "test");
	});

	t.test("onError hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		consumer.addHook("onMessage", async () => {
			throw new Error("test");
		});
		const messagePromise = new Promise<{
			hookName: HookName;
			message: Message;
			error: Error;
		}>((resolve) => {
			consumer.addHook(
				"onError",
				async (hookName: HookName, message: Message, error: Error) => {
					resolve({
						hookName,
						message,
						error,
					});
					return message;
				},
			);
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.message.Body, messageToSend.MessageBody);
		t.same(message.message.MD5OfBody, messageSent.MD5OfMessageBody);
		t.same(message.error.message, "Error running hook onMessage: test");
		t.same(message.hookName, "onMessage");
	});

	t.test("onSuccess hook", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<Message>((resolve) => {
			consumer.addHook("onHandlerSuccess", async (message: Message) => {
				resolve(message);
				return message;
			});
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.Body, messageToSend.MessageBody);
		t.same(message.MD5OfBody, messageSent.MD5OfMessageBody);
	});

	t.test("onStart hook", async (t) => {
		const { sqs } = t.context;
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
			autostart: false,
			handlerOptions: {
				executionTimeout: 0,
			},
			consumerOptions: {
				waitTimeSeconds: 1,
			},
			clientOptions: { sqsClient: sqs },
		});

		const startPromise = new Promise<boolean>((resolve) => {
			consumer.addHook("onStart", async () => {
				resolve(true);
			});
		});
		t.teardown(async () => {
			await consumer.stop(false, { abort: true });
		});
		await consumer.start();
		await t.resolves(startPromise);
		t.equal(await startPromise, true);
	});

	t.test("onStop hook", async (t) => {
		const { sqs } = t.context;
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
			autostart: false,
			handlerOptions: {
				executionTimeout: 0,
			},
			consumerOptions: {
				waitTimeSeconds: 1,
			},
			clientOptions: { sqsClient: sqs },
		});

		const stopPromise = new Promise<boolean>((resolve) => {
			consumer.addHook("onStop", async () => {
				resolve(true);
			});
		});
		await consumer.start();
		await consumer.stop(false, { abort: true });
		await t.resolves(stopPromise);
		t.equal(await stopPromise, true);
	});

	t.test("onSuccess hook (boolean return)", async (t) => {
		const { sqs } = t.context;

		const messageToSend = {
			MessageBody: "Hello World!",
		};

		const messageSent = await sqs.sendMessage(queueARN, messageToSend);

		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {
				return { success: true };
			},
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
			await consumer.stop(false, { abort: true });
		});
		const messagePromise = new Promise<Message>((resolve) => {
			consumer.addHook("onSuccess", async (message: Message) => {
				resolve(message);
				return true;
			});
		});
		await consumer.start();
		await t.resolves(messagePromise);
		const message = await messagePromise;
		t.same(message.Body, messageToSend.MessageBody);
		t.same(message.MD5OfBody, messageSent.MD5OfMessageBody);
	});
});
