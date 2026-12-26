import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // `prisma generate` runs at install time, when no database is configured.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
