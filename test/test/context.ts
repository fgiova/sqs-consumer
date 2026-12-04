import { setTimeout } from "node:timers/promises";
import type { Message } from "@fgiova/mini-sqs-client";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
import { test } from "tap";
import { getAbortSignal, SQSConsumer } from "../../src/index.ts";

const queueARN = "arn:aws:sqs:eu-central-1:000000000000:test-queue-context";

test("getAbortSignal", { only: true }, async (t) => {
	await t.test("returns undefined outside handler context", async (t) => {
		t.equal(getAbortSignal(), undefined);
	});

	await t.test("returns AbortSignal inside handler context", async (t) => {
		const sqs = new FakeSQSClient();
		const messageToSend = {
			MessageBody: "Hello World!",
		};
		await sqs.sendMessage(queueARN, messageToSend);

		const signalState = new Promise<{
			isSignal: boolean;
			aborted: boolean;
		}>((resolve) => {
			const consumer = new SQSConsumer({
				queueARN,
				handler: async (_message: Message) => {
					const signal = getAbortSignal();
					resolve({
						isSignal: signal instanceof AbortSignal,
						aborted: signal?.aborted ?? true,
					});
					return { success: true };
				},
				clientOptions: { sqsClient: sqs },
				consumerOptions: {
					waitTimeSeconds: 1,
				},
			});
			t.teardown(async () => {
				await consumer.stop(true, { abort: true });
			});
		});

		const state = await signalState;
		t.equal(state.isSignal, true);
		t.equal(state.aborted, false);
	});

	await t.test("signal aborts on handler timeout", async (t) => {
		const sqs = new FakeSQSClient();
		const messageToSend = {
			MessageBody: "Hello World!",
		};
		await sqs.sendMessage(queueARN, messageToSend);

		const abortReason = new Promise<unknown>((resolve) => {
			const consumer = new SQSConsumer({
				queueARN,
				handler: async (message: Message) => {
					const signal = getAbortSignal();
					await setTimeout(3_000);
					// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
					await sqs.deleteMessage(queueARN, message.ReceiptHandle!);
					resolve(signal?.reason);
					return { success: true };
				},
				handlerOptions: {
					executionTimeout: 500,
				},
				clientOptions: { sqsClient: sqs },
				consumerOptions: {
					waitTimeSeconds: 1,
				},
			});
			t.teardown(async () => {
				await consumer.stop(true, { abort: true });
			});
		});

		const reason = await abortReason;
		t.ok(reason instanceof Error);
		t.equal((reason as Error).name, "TimeoutError");
	});
});
