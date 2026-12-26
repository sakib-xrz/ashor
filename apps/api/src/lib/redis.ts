import { Redis } from "ioredis";
import { env } from "./env.ts";
import { log } from "./log.ts";

export function createRedis(): Redis {
  // BullMQ requires maxRetriesPerRequest: null on blocking connections.
  const client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  client.on("error", (error) => log.warn({ error: error.message }, "redis error"));
  return client;
}

export const redis = createRedis();
