import { setTimeout as setTimeoutAsync } from "node:timers/promises";
import type { Signer, SignerOptions } from "@fgiova/aws-signature";
import {
	type Message,
	MiniSQSClient,
	type SQSClientLike,
} from "@fgiova/mini-sqs-client";
// @ts-expect-error
import { Unpromise } from "@watchable/unpromise";
// @ts-expect-error
import pMap from "p-map";
import type { Pool } from "undici";
import { handlerContext } from "./context";
import { TimeoutError } from "./errors";
import { type HookCallback, type HookName, Hooks } from "./hooks";
import type { Logger } from "./logger";

export { getAbortSignal } from "./context";

type HandlerOptions = {
	deleteMessage?: boolean;
	extendVisibilityTimeout?: boolean;
	executionTimeout?: number;
	parallelExecution?: boolean;
};

type ClientOptions = {
	sqsClient?: SQSClientLike;
	endpoint?: string;
	undiciOptions?: Pool.Options;
	signer?: Signer | SignerOptions;
	destroySigner?: boolean;
};

type ConsumerOptions = {
	visibilityTimeout?: number;
	waitTimeSeconds?: number;
	itemsPerRequest?: number;
	messageAttributeNames?: string[];
	attributeNames?: string[];
	errorDelaySeconds?: number;
	errorDelayBackoff?: (attempt: number, message: Message) => number;
	maxReceiveCount?: number | ((attempt: number, message: Message) => number);
};

type ConsumerHookName = Exclude<HookName, "onStart" | "onStop">;

export type HooksOptions = {
	[H in ConsumerHookName]?: HookCallback<H>;
};

export type SQSConsumerOptions = {
	queueARN: string;
	handler: (message: Message) => Promise<unknown>;
	logger?: Logger;
	autostart?: boolean;
	handlerOptions?: HandlerOptions;
	clientOptions?: ClientOptions;
	consumerOptions?: ConsumerOptions;
	hooks?: HooksOptions;
};

export class SQSConsumer {
	private readonly queueARN: string;
	private readonly handlerOptions: Required<HandlerOptions>;
	private readonly clientOptions: Pick<ClientOptions, "destroySigner">;
	private readonly consumerOptions: Required<
		Omit<ConsumerOptions, "errorDelayBackoff" | "maxReceiveCount">
	> &
		Pick<ConsumerOptions, "errorDelayBackoff" | "maxReceiveCount">;
	private readonly sqsClient: SQSClientLike;
	private readonly hooks: Hooks;
	private readonly messageHandler: (message: Message) => Promise<unknown>;
	private running: boolean = false;
	private pollLoop: Promise<void> | null = null;
	private receiveAbort: AbortController | null = null;
	private backoffAbort: AbortController | null = null;
	private destroyed: boolean = false;
	private readonly logger: Logger;

	constructor(options: SQSConsumerOptions) {
		if (!options.queueARN) throw new Error("queueARN is required");
		if (!options.handler || typeof options.handler !== "function")
			throw new Error("handler is required and must be a function");
		this.logger = options.logger ?? console;
		this.hooks = new Hooks(this.logger);
		this.queueARN = options.queueARN;
		const region = this.queueARN.split(":").reverse()[2];
		this.clientOptions = {
			destroySigner: options.clientOptions?.destroySigner ?? true,
		};
		this.handlerOptions = {
			deleteMessage: options.handlerOptions?.deleteMessage ?? true,
			extendVisibilityTimeout:
				options.handlerOptions?.extendVisibilityTimeout ?? true,
			executionTimeout: options.handlerOptions?.executionTimeout ?? 30_000,
			parallelExecution: options.handlerOptions?.parallelExecution ?? true,
		};
		this.consumerOptions = {
			visibilityTimeout: options.consumerOptions?.visibilityTimeout ?? 30,
			waitTimeSeconds: options.consumerOptions?.waitTimeSeconds ?? 20,
			itemsPerRequest: options.consumerOptions?.itemsPerRequest ?? 10,
			messageAttributeNames:
				options.consumerOptions?.messageAttributeNames ?? [],
			attributeNames: [
				...new Set([
					...(options.consumerOptions?.attributeNames ?? []),
					...(options.consumerOptions?.errorDelayBackoff ||
					options.consumerOptions?.maxReceiveCount !== undefined
						? ["ApproximateReceiveCount"]
						: []),
				]),
			],
			errorDelaySeconds: options.consumerOptions?.errorDelaySeconds ?? 0,
			errorDelayBackoff: options.consumerOptions?.errorDelayBackoff,
			maxReceiveCount: options.consumerOptions?.maxReceiveCount,
		};
		this.sqsClient =
			options.clientOptions?.sqsClient ??
			new MiniSQSClient(
				region,
				options.clientOptions?.endpoint,
				options.clientOptions?.undiciOptions,
				options.clientOptions?.signer,
			);

		if (options.hooks) {
			for (const [key, value] of Object.entries(options.hooks)) {
				if (typeof value !== "function")
					throw new Error(`${key} must be a function`);
				// biome-ignore lint/suspicious/noExplicitAny: dynamic registration loses type correlation
				this.addHook(key as HookName, value as any);
			}
		}

		this.messageHandler = options.handler;

		if (options.autostart !== false) {
			void this.start();
		}
	}

	private async runOnMessageHook(message: Message) {
		try {
			await this.hooks.runHook("onMessage", message);
			const result = await this.runHandler(this.messageHandler, message);
			await this.hooks.runHook("onSuccess", message);
			return {
				message,
				result,
			};
		} catch (e) {
			await this.hooks.runHook("onError", "onMessage", message, e as Error);
			return {
				message,
				error: e,
			};
		}
	}

	private async runHandler(
		handler: typeof this.messageHandler,
		message: Message,
	) {
		let timeoutId: ReturnType<typeof setTimeout> | null = null;
		const abortController = new AbortController();
		try {
			let handlerResult: unknown;
			if (this.handlerOptions.executionTimeout) {
				const handlerPromise = handlerContext.run(
					{ signal: abortController.signal },
					() => handler(message),
				);
				// Swallow late rejection of the loser when timeout wins the race,
				// otherwise it surfaces as an unhandledRejection.
				handlerPromise.catch(() => {});
				handlerResult = await Unpromise.race([
					handlerPromise,
					new Promise((_resolve, reject) => {
						timeoutId = setTimeout(() => {
							const err = new TimeoutError("Handler execution timed out");
							abortController.abort(err);
							reject(err);
						}, this.handlerOptions.executionTimeout).unref();
					}),
				]);
			} else {
				handlerResult = await handlerContext.run(
					{ signal: abortController.signal },
					() => handler(message),
				);
			}
			await this.hooks.runHook("onHandlerSuccess", message);
			return handlerResult;
		} catch (error) {
			if (error instanceof TimeoutError) {
				await this.hooks.runHook("onHandlerTimeout", message);
			} else {
				await this.hooks.runHook("onHandlerError", message, error as Error);
			}
			throw error;
		} /* c8 ignore next 2 */ finally {
			if (timeoutId) clearTimeout(timeoutId);
		}
	}

	private haExtendVisibilityTimeout(
		pendingReceipts: Set<string>,
		visibilityTimeout: number,
	) {
		if (this.handlerOptions.extendVisibilityTimeout && visibilityTimeout > 0) {
			return setInterval(async () => {
				/* c8 ignore next 1 */
				if (!pendingReceipts.size) return;
				try {
					await this.sqsClient.changeMessageVisibilityBatch(
						this.queueARN,
						[...pendingReceipts],
						visibilityTimeout,
					);
				} /* c8 ignore next 3 */ catch (e) {
					await this.hooks.runHook("onSQSError", e as Error);
				}
			}, visibilityTimeout * 500);
		}
		return null;
	}

	private async deleteMessages(
		messagesResults: Awaited<ReturnType<typeof this.runOnMessageHook>>[],
	) {
		const candidatesToDelete: string[] = [];
		const candidateToRelease: {
			receiptHandle: string;
			visibilityTimeout: number;
		}[] = [];
		for (const result of messagesResults) {
			if (result.error) {
				let delaySeconds = this.consumerOptions.errorDelaySeconds;
				const maxReceiveCount = this.consumerOptions.maxReceiveCount;
				if (maxReceiveCount !== undefined) {
					try {
						const receiveCount = Number(
							/* c8 ignore next 1 */
							result.message.Attributes?.ApproximateReceiveCount ?? 0,
						);
						if (
							receiveCount >=
							(typeof maxReceiveCount === "function"
								? maxReceiveCount(receiveCount, result.message)
								: maxReceiveCount)
						) {
							const toDelete = await this.hooks.runHook(
								"onMaxReceiveCountExceeded",
								result.message,
								receiveCount,
							);
							if (toDelete) {
								// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
								candidatesToDelete.push(result.message.ReceiptHandle!);
								continue;
							}
						}
					} catch (e) {
						await this.hooks.runHook("onSQSError", e as Error, result.message);
					}
				}
				if (this.consumerOptions.errorDelayBackoff) {
					try {
						delaySeconds = this.consumerOptions.errorDelayBackoff(
							/* c8 ignore next 1 */
							Number(result.message.Attributes?.ApproximateReceiveCount ?? 0),
							result.message,
						);
					} catch (e) {
						await this.hooks.runHook("onSQSError", e as Error, result.message);
					}
				}

				candidateToRelease.push({
					// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
					receiptHandle: result.message.ReceiptHandle!,
					visibilityTimeout: Math.min(
						43_200,
						Math.max(0, Math.trunc(delaySeconds) || 0),
					),
				});
			} else if (this.handlerOptions.deleteMessage) {
				// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
				candidatesToDelete.push(result.message.ReceiptHandle!);
			}
		}
		if (candidatesToDelete.length) {
			await this.sqsClient.deleteMessageBatch(
				this.queueARN,
				candidatesToDelete,
			);
		}
		if (candidateToRelease.length) {
			await this.sqsClient.changeMessageVisibilityBatch(
				this.queueARN,
				candidateToRelease,
			);
		}
	}

	private async pollMessages() {
		let consecutiveErrors = 0;
		while (this.running) {
			try {
				const visibilityTimeout = this.consumerOptions.visibilityTimeout;
				const messagesResult = await this.sqsClient.receiveMessage(
					this.queueARN,
					{
						WaitTimeSeconds: this.consumerOptions.waitTimeSeconds,
						MaxNumberOfMessages: this.consumerOptions.itemsPerRequest,
						VisibilityTimeout: visibilityTimeout,
						MessageAttributeNames: this.consumerOptions.messageAttributeNames,
						AttributeNames: this.consumerOptions.attributeNames,
					},
					{ signal: this.receiveAbort?.signal },
				);
				const messages = await this.hooks.runHook(
					"onPoll",
					/* c8 ignore next 1 */
					messagesResult.Messages ?? [],
				);
				if (messages.length) {
					const pendingReceipts = new Set(
						// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
						messages.map((message) => message.ReceiptHandle!),
					);
					const haTimeout = this.haExtendVisibilityTimeout(
						pendingReceipts,
						visibilityTimeout,
					);
					try {
						if (this.handlerOptions.parallelExecution) {
							const results = await pMap(
								messages,
								async (message) => {
									return await this.runOnMessageHook(message);
								},
								{
									concurrency: 10,
									stopOnError: false,
								},
							);
							pendingReceipts.clear();
							await this.deleteMessages(results);
						} else {
							for (const message of messages) {
								const result = await this.runOnMessageHook(message);
								// biome-ignore lint/style/noNonNullAssertion: ReceiptHandle must be present here
								pendingReceipts.delete(message.ReceiptHandle!);
								await this.deleteMessages([result]);
							}
						}
					} finally {
						if (haTimeout) clearInterval(haTimeout);
					}
				}
				consecutiveErrors = 0;
			} catch (e) {
				await this.hooks.runHook("onSQSError", e as Error);
				await setTimeoutAsync(
					Math.min(1000 * 2 ** consecutiveErrors++, 30_000),
					undefined,
					{ signal: this.backoffAbort?.signal },
				).catch(() => {});
			}
		}
	}

	public async start() {
		try {
			if (this.running) throw new Error("Consumer is already running");
			if (this.pollLoop) throw new Error("Consumer is stopping");
			if (this.destroyed) throw new Error("Consumer is destroyed");
			this.running = true;
			this.receiveAbort = new AbortController();
			this.backoffAbort = new AbortController();
			this.pollLoop = this.pollMessages().finally(() => {
				this.pollLoop = null;
			});
		} finally {
			await this.hooks.runHook("onStart", this);
		}
	}

	public async stop(destroy = false, { abort = false } = {}) {
		try {
			if (!this.running) throw new Error("Consumer is not running");
			this.running = false;
			this.backoffAbort?.abort();
			// SQS keeps an aborted long poll open server-side: messages it picks up stay hidden for VisibilityTimeout
			if (abort) this.receiveAbort?.abort();
			await this.pollLoop;
			if (destroy) {
				await this.sqsClient.destroy(this.clientOptions.destroySigner);
				this.destroyed = true;
			}
		} finally {
			await this.hooks.runHook("onStop", this);
		}
	}

	public get isRunning() {
		return this.running;
	}
	public addHook<H extends HookName>(hookName: H, value: HookCallback<H>) {
		this.hooks.addHook(hookName, value);
		return this;
	}
}
