import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.ts";
import { env } from "./env.ts";

export const db = new PrismaClient({
  // Keep timestamp decoding and pagination cursors consistent across database hosts.
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max: env.DATABASE_POOL_SIZE, options: "-c timezone=UTC" }),
  transactionOptions: { maxWait: 10_000, timeout: 15_000 },
});

export type Tx = Prisma.TransactionClient;
export { Prisma };

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
