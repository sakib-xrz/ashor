/**
 * A stand-in for an external payment provider. It shares nothing with the booking code except the
 * webhook secret: it learns the reference and amount, and reports back only through the webhook.
 */
import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { env } from "../lib/env.ts";
import { createRedis } from "../lib/redis.ts";
import { signWebhook } from "../modules/payments/payments.service.ts";

export const GATEWAY_QUEUE = "gateway-webhooks";
const RETRIES = 5;

export type GatewayAction = "succeed" | "fail" | "succeed_twice" | "succeed_late";

export interface Delivery {
  /** Fixed for every retry, so the receiver sees the same event_id. */
  body: string;
}

let queue: Queue<Delivery> | undefined;
const getQueue = () => (queue ??= new Queue<Delivery>(GATEWAY_QUEUE, { connection: createRedis() }));

export async function pay(payment: { ref: string; amountBdt: number }, action: GatewayAction): Promise<void> {
  const body = JSON.stringify({
    event_id: `evt_${randomUUID()}`,
    type: action === "fail" ? "payment.failed" : "payment.succeeded",
    payment_ref: payment.ref,
    amount: payment.amountBdt,
  });
  const options = {
    attempts: 1 + RETRIES,
    backoff: { type: "exponential", delay: 1_000 },
    delay: action === "succeed_late" ? env.GATEWAY_LATE_SECONDS * 1_000 : 0,
    removeOnComplete: 1_000,
    removeOnFail: 1_000,
  };
  const copies = action === "succeed_twice" ? 2 : 1;
  await getQueue().addBulk(Array.from({ length: copies }, () => ({ name: "deliver", data: { body }, opts: options })));
}

/** Every attempt is signed again with a new timestamp. Anything but 2xx throws, and BullMQ retries. */
export async function deliver({ body }: Delivery): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const response = await fetch(env.WEBHOOK_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Timestamp": timestamp,
      "X-Signature": signWebhook(timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`webhook answered ${response.status}`);
}

export async function closeGateway(): Promise<void> {
  await queue?.close();
}
