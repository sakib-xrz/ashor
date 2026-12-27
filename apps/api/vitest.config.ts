import "dotenv/config";
import { defineConfig } from "vitest/config";

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/stagepass_test";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: "test/setup.ts",
    // The tests share one real PostgreSQL and move the clock, so files run one after another.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
      JWT_SECRET: "test-secret-test-secret-test-secret-1234",
      WEBHOOK_SECRET: "whsec_fullstack_test",
      HOLD_LIMIT_PER_MINUTE: "20",
      LOGIN_LIMIT_PER_MINUTE: "1000",
    },
  },
});
