import { createServer } from "node:http";
import { createApp } from "./app.ts";
import { closeGateway } from "./gateway/gateway.ts";
import { db } from "./lib/db.ts";
import { env } from "./lib/env.ts";
import { log } from "./lib/log.ts";
import { redis } from "./lib/redis.ts";
import { attachSocketServer } from "./socket.ts";

const server = createServer(createApp());
const sockets = attachSocketServer(server);
server.listen(env.PORT, () => log.info({ port: env.PORT }, "api listening"));

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "stopping");
  setTimeout(() => process.exit(1), 10_000).unref();
  await sockets.close();
  await new Promise((resolve) => server.close(resolve));
  await closeGateway();
  await db.$disconnect();
  redis.disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));
