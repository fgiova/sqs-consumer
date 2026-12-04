# SQS consumer using undici

[![NPM version](https://img.shields.io/npm/v/@fgiova/sqs-consumer.svg?style=flat)](https://www.npmjs.com/package/@fgiova/sqs-consumer)
![CI workflow](https://github.com/fgiova/sqs-consumer/actions/workflows/node.js.yml/badge.svg)
[![TypeScript](https://img.shields.io/badge/%3C%2F%3E-TypeScript-%230074c1.svg)](http://www.typescriptlang.org/)
[![Linted with Biome](https://img.shields.io/badge/Linted_with-Biome-60a5fa?style=flat&logo=biome)](https://biomejs.dev)
[![Maintainability](https://qlty.sh/gh/fgiova/projects/sqs-consumer/maintainability.svg)](https://qlty.sh/gh/fgiova/projects/sqs-consumer)
[![Code Coverage](https://qlty.sh/gh/fgiova/projects/sqs-consumer/coverage.svg)](https://qlty.sh/gh/fgiova/projects/sqs-consumer)

## Description
This module allows consuming SQS messages using @fgiova/mini-sqs-client thorough the aws-json protocol with "undici" as http agent .<br />
The @fgiova/aws-signature module is used for signing requests to optimize performance. <br />

## Installation
```bash
npm install @fgiova/sqs-consumer
```
## Usage

```typescript
import {SQSConsumer} from '@fgiova/sqs-consumer'

const consumer = new SQSConsumer({
    queueARN: "arn:aws:sqs:eu-central-1:000000000000:test-queue-hooks",
    handler: async (message) => {
        console.log(message.Body);
    }
});

```

## Handler cancellation on timeout

When `handlerOptions.executionTimeout` triggers, the consumer aborts the in-flight handler via an `AbortSignal` exposed through `AsyncLocalStorage`. The handler does not need to receive the signal as an argument — it is retrieved on demand using the `getAbortSignal` helper. Pass it to any cancellable async API (`fetch`, `undici`, timers, streams) to release resources promptly and avoid zombie handlers retaining memory after a timeout.

```typescript
import { SQSConsumer, getAbortSignal } from '@fgiova/sqs-consumer'

const consumer = new SQSConsumer({
    queueARN: "arn:aws:sqs:eu-central-1:000000000000:test-queue-hooks",
    handler: async (message) => {
        const signal = getAbortSignal();
        const res = await fetch("https://api.example.com/work", { signal });
        return res.json();
    }
});
```

`getAbortSignal()` returns `undefined` when called outside a handler execution context. Handlers that ignore it keep working unchanged.

## Options
| Option          | Type                                | Default | Description                                        |
|-----------------|-------------------------------------|---------|----------------------------------------------------|
| queueARN        | string                              |         | The ARN of the queue to consume                    |
| handler         | (message: Message) => Promise<void> |         | The handler function to be called for each message |
| logger          | Logger                              | console | The logger to be used                              |
| autoStart       | boolean                             | true    | Whether to start the consumer automatically        |
| handlerOptions  | HandlerOptions                      |         | The options for the handler                        |
| clientOptions   | ClientOptions                       |         | The options for the client                         |
| consumerOptions | ConsumerOptions                     |         | The options for the consumer                       |
| hooks           | HooksOptions                        |         | The hooks to be called on specific events          |

### HandlerOptions
| Option                  | Type    | Default | Description                                                                                              |
|-------------------------|---------|---------|----------------------------------------------------------------------------------------------------------|
| deleteMessage           | boolean | true    | Whether to delete the message after handling (if handler execute without any error)                      |
| extendVisibilityTimeout | boolean | true    | Whether to extend the visibility timeout during message handling                                         |
| executionTimeout        | number  | 30000   | The timeout for the handler execution in ms                                                              |
| parallelExecution       | boolean | true    | If true execute handler in parallel for each batch of messages received, otherwise execute consecutively |

### ClientOptions
| Option           | Type                   | Default | Description                                                                                               |
|------------------|------------------------|---------|-----------------------------------------------------------------------------------------------------------|
| sqsClient        | SQSClientLike          |         | The SQS client to be used (a MiniSQSClient or a FakeSQSClient). If not provided, a new client will be created using the queueARN. |
| endpoint         | string                 |         | The endpoint to be used for the client. If not provided, the endpoint will be inferred from the queueARN. |
| undiciOptions    | Pool.Options           |         | The options for the undici client.                                                                        |
| signer           | Signer / SignerOptions |         | The signer to be used for signing requests. If not provided, a new singleton signer will be created.      |
| destroySigner    | boolean                | true    | Whether to destroy the signer when the consumer is destroyed.                                             |

### ConsumerOptions
| Option                | Type                        | Default | Description                                                                                                                                  |
|-----------------------|-----------------------------|---------|----------------------------------------------------------------------------------------------------------------------------------------------|
| visibilityTimeout     | number                      | 30      | The visibility timeout for the messages in seconds                                                                                           |
| waitTimeSeconds       | number                      | 20      | The wait time for the receiveMessage call in seconds                                                                                         |
| itemsPerRequest       | number                      | 10      | The maximum number of messages to be received at once                                                                                        |
| messageAttributeNames | string[]                    | []      | The message attribute names to be included in the response                                                                                   |
| attributeNames        | string[]                    | []      | The attribute names to be included in the response                                                                                           |
| errorDelaySeconds     | number                      | 0       | Seconds a failed message stays invisible before it can be received again                                                                     |
| errorDelayBackoff     | (attempt: number, message: Message) => number |  | Returns the delay in seconds for a failed message, given its `ApproximateReceiveCount` and the message itself. Takes precedence over `errorDelaySeconds` |
| maxReceiveCount       | number / (attempt: number, message: Message) => number |  | Receive count after which a failed message triggers `onMaxReceiveCountExceeded`. A function receives the `ApproximateReceiveCount` and the message, and returns the threshold |

Delays are truncated to an integer and clamped to the SQS range 0–43200 seconds. When `errorDelayBackoff` is set, `ApproximateReceiveCount` is added to `attributeNames` automatically. If `errorDelayBackoff` throws, the error is reported to `onSQSError` together with the message and `errorDelaySeconds` is used instead.

> **Note:** SQS counts the 12-hour visibility limit from when the message was received, not from when the delay is set. A delay that exceeds the remaining time (roughly `43200 - executionTimeout - visibility extensions`) is silently rejected by SQS and the message is retried after its current visibility timeout. Keep delays well below 12 hours, and keep their sum below the queue's `MessageRetentionPeriod`, or the message expires without reaching the DLQ.
>
> Every retry increments `ApproximateReceiveCount`, so with a redrive policy the message moves to the DLQ after `maxReceiveCount` attempts: size the backoff accordingly. On FIFO queues a delayed message blocks its whole message group until the delay expires.

```typescript
const consumer = new SQSConsumer({
	queueARN: "arn:aws:sqs:eu-central-1:000000000000:test",
	handler: async (message) => { /* ... */ },
	consumerOptions: {
		// 1st failure: 2s, 2nd: 4s, 3rd: 8s ... capped at 15 minutes
		errorDelayBackoff: (attempt) => Math.min(2 ** attempt, 900),
	},
});
```

When a message fails and its `ApproximateReceiveCount` reaches `maxReceiveCount`, the `onMaxReceiveCountExceeded` hook is called with the message and its receive count. **The message is deleted unless a hook returns `false`**, including when no hook is registered: return `false` to release it with the usual error delay instead. When `maxReceiveCount` is set, `ApproximateReceiveCount` is added to `attributeNames` automatically. If the `maxReceiveCount` function throws, the error is reported to `onSQSError` together with the message and the message is released.

> **Note:** if the queue has a redrive policy, set `maxReceiveCount` below the queue's own `maxReceiveCount`, or SQS moves the message to the DLQ before the hook is called.

```typescript
const consumer = new SQSConsumer({
	queueARN: "arn:aws:sqs:eu-central-1:000000000000:test",
	handler: async (message) => { /* ... */ },
	consumerOptions: {
		maxReceiveCount: 5,
	},
});
consumer.addHook("onMaxReceiveCountExceeded", async (message, count) => {
	await archive(message); // keep a copy, then let the consumer delete it
});
```

### Hooks
| Option           | Type                                                                  | Description                                                         |
|------------------|-----------------------------------------------------------------------|---------------------------------------------------------------------|
| onPoll           | (messages: Message[]) => Promise<Message[]>                           | Called when the consumer polls for messages                         |
| onMessage        | (message: Message) => Promise<Message>                                | Called when the consumer receives a message                         |
| onHandlerSuccess | (message: Message) => Promise<Message>                                | Called when the consumer handles a message successfully             |
| onHandlerTimeout | (message: Message) => Promise<boolean>                                | Called when the consumer handler execution exceed executionTimeout  |
| onHandlerError   | (message: Message, error: Error) => Promise<boolean>                  | Called when the consumer handler execution throws an error          |
| onMaxReceiveCountExceeded | (message: Message, count: number) => Promise<boolean> | Called when a failed message reaches `maxReceiveCount`. Return `false` to keep the message, otherwise it is deleted |
| onSuccess        | (message: Message) => Promise<boolean>                                | Called when the consumer handler execution finishes successfully    |
| onError          | (hook: HookName, message: Message, error: Error) => Promise<boolean>  | Called when the consumer handler execution throws an uncaught error |
| onSQSError       | (error: Error, message?: Message) => Promise<void>                    | Called when the consumer receives an error from the SQS service     |

## API

```typescript
SQSConsumer(options: SQSConsumerOptions)
SQSConsumer.start(): Promise<void>
SQSConsumer.stop(destroyConsumer = false, { abort = false } = {}): Promise<void>
SQSConsumer.addHook<H extends HookName>(hookName: H, value: HookCallback<H>): this
getAbortSignal(): AbortSignal | undefined
```

`stop()` waits for the pending long poll (up to `waitTimeSeconds`) and for the in-flight handlers.
With `{ abort: true }` it cancels the pending long poll and returns right away.
SQS keeps an aborted long poll open on its side, though: messages that arrive meanwhile are delivered to it and stay hidden for `visibilityTimeout`.
Use `abort` in tests, or when a fast shutdown matters more than that delay.

## Testing
Inject a `FakeSQSClient` from `@fgiova/mini-sqs-client/testing` to test a consumer without SQS or LocalStack:

```typescript
import { FakeSQSClient } from "@fgiova/mini-sqs-client/testing";

const sqs = new FakeSQSClient();
const consumer = new SQSConsumer({ queueARN, handler, clientOptions: { sqsClient: sqs } });

await sqs.sendMessage(queueARN, { MessageBody: "hello" });
await sqs.waitUntilDrained(queueARN);
sqs.assertDeleted(queueARN, 1);

await consumer.stop(true, { abort: true });
```

## License
Licensed under [MIT](./LICENSE).
