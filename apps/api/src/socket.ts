import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { now } from "./lib/clock.ts";
import { db } from "./lib/db.ts";
import { env } from "./lib/env.ts";
import { SEAT_CHANNEL, type SeatUpdate } from "./lib/live.ts";
import { log } from "./lib/log.ts";
import { createRedis } from "./lib/redis.ts";
import { ACCESS_COOKIE, readAccessToken } from "./modules/auth/auth.service.ts";
import { requireVisibleEvent } from "./modules/events/events.service.ts";

const HEARTBEAT_MS = 5_000;

interface Client {
  socket: WebSocket;
  isAlive: boolean;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  const pair = header?.split(";").find((part) => part.trim().startsWith(`${name}=`));
  return pair && decodeURIComponent(pair.trim().slice(name.length + 1));
}

/**
 * GET /ws?eventId=... Server to browser only.
 * - "seats": a committed change, with its version. A client that sees a gap reloads the map.
 * - "heartbeat": the current version every few seconds, so even a lost last message is noticed.
 */
export function attachSocketServer(server: Server): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map<string, Set<Client>>();
  const subscriber = createRedis();

  subscriber.subscribe(SEAT_CHANNEL).catch((error) => log.error({ err: error }, "cannot subscribe to seat updates"));
  subscriber.on("message", (_channel, text) => {
    const { eventId } = JSON.parse(text) as SeatUpdate;
    for (const { socket } of rooms.get(eventId) ?? []) if (socket.readyState === WebSocket.OPEN) socket.send(text);
  });

  const heartbeat = setInterval(async () => {
    if (rooms.size === 0) return;
    try {
      const events = await db.event.findMany({
        where: { id: { in: [...rooms.keys()] } },
        select: { id: true, seatVersion: true },
      });
      for (const { id, seatVersion } of events) {
        const message = JSON.stringify({ type: "heartbeat", eventId: id, version: seatVersion, serverTime: now() });
        for (const client of rooms.get(id) ?? []) {
          if (!client.isAlive) {
            client.socket.terminate();
            continue;
          }
          client.isAlive = false;
          client.socket.ping();
          client.socket.send(message);
        }
      }
    } catch (error) {
      log.warn({ err: error }, "heartbeat failed");
    }
  }, HEARTBEAT_MS);

  const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") return void refuse(socket, "404 Not Found");
    if (req.headers.origin && req.headers.origin !== env.WEB_ORIGIN) return void refuse(socket, "403 Forbidden");
    const session = await readAccessToken(cookieValue(req.headers.cookie, ACCESS_COOKIE));
    if (!session) return void refuse(socket, "401 Unauthorized");
    const eventId = z.uuid().safeParse(url.searchParams.get("eventId"));
    if (!eventId.success) return void refuse(socket, "404 Not Found");
    try {
      await requireVisibleEvent(session.user, eventId.data);
    } catch {
      return void refuse(socket, "404 Not Found");
    }
    wss.handleUpgrade(req, socket, head, (ws) => join(ws, eventId.data, session.expiresAt));
  }

  function join(socket: WebSocket, eventId: string, expiresAt: Date): void {
    const client: Client = { socket, isAlive: true };
    const room = rooms.get(eventId) ?? new Set<Client>();
    room.add(client);
    rooms.set(eventId, room);
    // A socket must not outlive the session that opened it. The browser refreshes and reconnects.
    const expiry = setTimeout(() => socket.close(4401, "session expired"), Math.max(0, expiresAt.getTime() - Date.now()));
    socket.on("pong", () => (client.isAlive = true));
    socket.on("error", (error) => log.debug({ err: error }, "socket error"));
    socket.on("close", () => {
      clearTimeout(expiry);
      room.delete(client);
      if (room.size === 0 && rooms.get(eventId) === room) rooms.delete(eventId);
    });
  }

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    upgrade(req, socket, head).catch((error) => {
      log.error({ err: error }, "upgrade failed");
      socket.destroy();
    });
  });

  return {
    close: async () => {
      clearInterval(heartbeat);
      for (const room of rooms.values()) for (const { socket } of room) socket.close(1001, "server restarting");
      wss.close();
      subscriber.disconnect();
    },
  };
}
