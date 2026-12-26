import type { Tx } from "./db.ts";
import { log } from "./log.ts";
import { redis } from "./redis.ts";

export type SeatStatus = "FREE" | "HELD" | "SOLD";

export interface SeatChange {
  id: string;
  status: SeatStatus;
  /** For HELD seats: when the hold ends, so a map can free it even if no message arrives. */
  until?: string;
}

export interface SeatUpdate {
  type: "seats";
  eventId: string;
  version: number;
  changes: SeatChange[];
}

export const SEAT_CHANNEL = "seat-updates";

/** Call last in a transaction: it locks the event row until commit, which orders the versions. */
export async function nextSeatVersion(tx: Tx, eventId: string): Promise<number> {
  const event = await tx.event.update({
    where: { id: eventId },
    data: { seatVersion: { increment: 1 } },
    select: { seatVersion: true },
  });
  return event.seatVersion;
}

/** Call after commit. A lost message is not a problem: clients see the version gap and reload. */
export async function publishSeats(update: SeatUpdate | null): Promise<void> {
  if (!update || update.changes.length === 0) return;
  try {
    if (redis.status !== "ready") throw new Error("redis is not ready");
    await redis.publish(SEAT_CHANNEL, JSON.stringify(update));
  } catch (error) {
    log.warn({ err: error, version: update.version }, "seat update not published");
  }
}
