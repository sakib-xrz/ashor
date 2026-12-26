import { Queue, Worker } from "bullmq";
import { deliver, GATEWAY_QUEUE, type Delivery } from "./gateway/gateway.ts";
import { db } from "./lib/db.ts";
import { log } from "./lib/log.ts";
import { createRedis, redis } from "./lib/redis.ts";
import { sweepExpiredHolds } from "./modules/bookings/holds.service.ts";
import { issueTickets, relayOutbox } from "./modules/tickets/tickets.service.ts";

const TICKET_QUEUE = "tickets";
const connection = createRedis();
const tickets = new Queue<{ bookingId: string }>(TICKET_QUEUE, { connection });

const workers = [
  new Worker<{ bookingId: string }>(TICKET_QUEUE, (job) => issueTickets(job.data.bookingId), {
    connection: createRedis(),
    concurrency: 10,
  }),
  new Worker<Delivery>(GATEWAY_QUEUE, (job) => deliver(job.data), { connection: createRedis(), concurrency: 10 }),
];
for (const worker of workers) {
  worker.on("failed", (job, error) => log.warn({ queue: worker.name, job: job?.id, attempt: job?.attemptsMade, error: error.message }, "job failed"));
  worker.on("error", (error) => log.warn({ queue: worker.name, error: error.message }, "worker error"));
}

const enqueue = (job: { id: string; bookingId: string }) =>
  tickets.add("issue", { bookingId: job.bookingId }, {
    jobId: `outbox-${job.id}`,
    attempts: 10,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: 1_000,
  });

let stopping = false;
/** Runs a task once a second. The next run starts only after the previous one ended. */
async function everySecond(name: string, task: () => Promise<unknown>): Promise<void> {
  while (!stopping) {
    await task().catch((error) => log.error({ err: error, task: name }, "task failed"));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
const loops = [everySecond("sweep holds", () => sweepExpiredHolds()), everySecond("relay outbox", () => relayOutbox(enqueue))];
log.info("worker started");

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 10_000).unref();
  await Promise.all([...workers.map((w) => w.close()), ...loops]);
  await tickets.close();
  await db.$disconnect();
  redis.disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
