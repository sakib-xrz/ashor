import { defineConfig } from "@playwright/test";

/** Needs the whole stack running (docker compose up) and Chrome installed. */
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60_000,
  use: { baseURL: process.env.WEB_URL ?? "http://localhost:3000", channel: "chrome", screenshot: "only-on-failure" },
});
