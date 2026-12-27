import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

/** Starts every run from an empty database built by the real migrations. */
export default function setup(project: TestProject): void {
  const url = project.config.env.DATABASE_URL!;
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("Refusing to reset a database whose name does not end in _test.");
  const env = { ...process.env, DATABASE_URL: url };
  execFileSync("npx", ["tsx", "test/reset-db.ts"], { env, stdio: "inherit" });
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env, stdio: "pipe" });
}
