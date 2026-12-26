import { AppError } from "./errors.ts";
import { log } from "./log.ts";
import { redis } from "./redis.ts";

/** Fixed one-minute window. If Redis is down we let the request through: selling matters more than limiting. */
export async function limitPerMinute(key: string, max: number, message: string): Promise<void> {
  let count = 0;
  try {
    const name = `limit:${key}:${Math.floor(Date.now() / 60_000)}`;
    if (redis.status !== "ready") throw new Error("redis is not ready");
    const result = await redis.multi().incr(name).expire(name, 120).exec();
    count = Number(result?.[0]?.[1] ?? 0);
  } catch (error) {
    log.warn({ err: error }, "rate limit skipped");
  }
  if (count > max) throw new AppError(429, "TOO_MANY_REQUESTS", message);
}
