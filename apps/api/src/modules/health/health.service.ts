import { db } from "../../lib/db.ts";
import { redis } from "../../lib/redis.ts";
import { AppError } from "../../lib/errors.ts";

export async function checkReadiness() {
  await db.$queryRaw`SELECT 1`;
  if (redis.status !== "ready") throw new AppError(503, "NOT_READY", "Redis is not connected.");
}
