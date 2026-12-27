import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(8000),
  LOG_LEVEL: z.string().default("info"),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(20),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, "use at least 32 characters"),
  ACCESS_TOKEN_SECONDS: z.coerce.number().int().default(15 * 60),
  REFRESH_TOKEN_SECONDS: z.coerce.number().int().default(7 * 24 * 3600),
  COOKIE_SECURE: z.stringbool().default(false),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  WEBHOOK_SECRET: z.string().min(1),
  WEBHOOK_URL: z.string().default("http://localhost:8000/webhooks/payment"),
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().default(300),
  GATEWAY_LATE_SECONDS: z.coerce.number().int().default(540),
  HOLD_LIMIT_PER_MINUTE: z.coerce.number().int().default(20),
  LOGIN_LIMIT_PER_MINUTE: z.coerce.number().int().default(20),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:\n" + z.prettifyError(parsed.error));
  process.exit(1);
}
export const env = parsed.data;
