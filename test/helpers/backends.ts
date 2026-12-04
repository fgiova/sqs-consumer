import { MiniSQSClient, type SQSClientLike } from "@fgiova/mini-sqs-client";
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";
// biome-ignore lint/suspicious/noTsIgnore: is a Test file
// @ts-ignore
import { sqsPurge } from "./sqsMessage";

export type Backend = {
	name: "fake" | "localstack";
	create(queueARN: string): {
		sqs: SQSClientLike;
		cleanup(): Promise<void>;
	};
};

export const backends: Backend[] = [
	{
		name: "fake",
		create() {
			const sqs = new FakeSQSClient();
			return {
				sqs,
				cleanup: async () => {
					await sqs.destroy();
				},
			};
		},
	},
	{
		name: "localstack",
		create(queueARN) {
			const sqs = new MiniSQSClient(
				"eu-central-1",
				process.env.LOCALSTACK_ENDPOINT,
			);
			return {
				sqs,
				cleanup: async () => {
					await sqsPurge(queueARN);
					await sqs.destroy(false);
				},
			};
		},
	},
];
