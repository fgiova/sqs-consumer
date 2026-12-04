import { EventEmitter, once } from "node:events";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
import { test } from "tap";
import { SQSConsumer } from "../../src/index.ts";

const queueARN = "arn:aws:sqs:eu-central-1:000000000000:fake-queue";

test("sqs-consumer with FakeSQSClient", async (t) => {
	await t.test("consumes and deletes a message", async (t) => {
		const sqs = new FakeSQSClient();
		const bodies: string[] = [];
		const consumer = new SQSConsumer({
			queueARN,
			handler: async (message) => {
				bodies.push(message.Body as string);
			},
			clientOptions: { sqsClient: sqs },
		});
		t.teardown(() => consumer.stop(true, { abort: true }));
		await sqs.sendMessage(queueARN, { MessageBody: "hello" });
		await sqs.waitUntilDrained(queueARN, { timeout: 2000 });
		t.same(bodies, ["hello"]);
		sqs.assertDeleted(queueARN, 1);
	});

	await t.test("stop() waits for the pending long poll", async (t) => {
		const sqs = new FakeSQSClient();
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {},
			clientOptions: { sqsClient: sqs },
			consumerOptions: { waitTimeSeconds: 1 },
		});
		await new Promise((resolve) => setImmediate(resolve));
		const started = Date.now();
		await consumer.stop(true);
		t.ok(Date.now() - started >= 900, "stop waited for WaitTimeSeconds");
	});

	await t.test("stop({ abort: true }) interrupts long polling", async (t) => {
		const sqs = new FakeSQSClient();
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {},
			clientOptions: { sqsClient: sqs },
			consumerOptions: { waitTimeSeconds: 20 },
		});
		await new Promise((resolve) => setImmediate(resolve));
		const started = Date.now();
		await consumer.stop(true, { abort: true });
		t.ok(Date.now() - started < 500, "stop did not wait for WaitTimeSeconds");
	});

	await t.test("stop() interrupts the error backoff", async (t) => {
		const sqs = new FakeSQSClient();
		const errors = new EventEmitter();
		sqs.failNext("receiveMessage", new Error("boom"));
		const consumer = new SQSConsumer({
			queueARN,
			handler: async () => {},
			clientOptions: { sqsClient: sqs },
			hooks: {
				onSQSError: async (error) => {
					errors.emit("error-seen", error);
				},
			},
		});
		const [error] = await once(errors, "error-seen");
		t.equal(error.message, "boom");
		const started = Date.now();
		await consumer.stop(true);
		t.ok(Date.now() - started < 500, "stop did not wait for the 1s backoff");
	});
});
