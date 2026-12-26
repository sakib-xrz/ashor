import type { RowState } from "../../domain/seat-rules.ts";
import type { BookingStatus } from "../../generated/prisma/enums.ts";
import { Prisma, type Tx } from "../../lib/db.ts";

/**
 * Lock order for every seat change: seat rows (by id) -> booking -> payment -> event.
 * One order everywhere means no deadlocks. `booking_seats.active` only changes while
 * the seat's row is locked.
 */
export async function lockRows(tx: Tx, rowIds: string[]): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM seat_rows WHERE id = ANY(${[...new Set(rowIds)]}::uuid[]) ORDER BY id FOR UPDATE`;
}

export interface OwnedSeat {
  id: string;
  label: string;
  number: number;
  rowId: string;
  rowLabel: string;
  rowOrder: number;
  sectionId: string;
  section: string;
  price: number;
  /** The active booking on this seat, if any. */
  bookingId: string | null;
  bookingStatus: BookingStatus | null;
  holdExpiresAt: Date | null;
}

export async function seatsWithOwners(
  tx: Tx,
  where: { rowIds: string[] } | { sectionId: string } | { eventId: string },
): Promise<OwnedSeat[]> {
  const filter =
    "rowIds" in where
      ? Prisma.sql`s.row_id = ANY(${where.rowIds}::uuid[])`
      : "sectionId" in where
        ? Prisma.sql`s.section_id = ${where.sectionId}::uuid`
        : Prisma.sql`s.event_id = ${where.eventId}::uuid`;
  return tx.$queryRaw<OwnedSeat[]>`
    SELECT s.id, s.label, s.number, s.row_id AS "rowId", r.label AS "rowLabel", r.sort_order AS "rowOrder",
           s.section_id AS "sectionId", c.name AS section, c.price,
           b.id AS "bookingId", b.status::text AS "bookingStatus", b.hold_expires_at AS "holdExpiresAt"
    FROM seats s
    JOIN seat_rows r ON r.id = s.row_id
    JOIN sections c ON c.id = s.section_id
    LEFT JOIN booking_seats bs ON bs.seat_id = s.id AND bs.active
    LEFT JOIN bookings b ON b.id = bs.booking_id
    WHERE ${filter}
    ORDER BY c.sort_order, r.sort_order, s.number`;
}

/** A hold stops counting the moment it expires, whether or not the worker has cleaned it up. */
export function isTaken(seat: OwnedSeat, at: Date): boolean {
  if (!seat.bookingId) return false;
  return !(seat.bookingStatus === "HELD" && seat.holdExpiresAt! <= at) && seat.bookingStatus !== "EXPIRED";
}

/** Clears expired owners from seats whose rows are locked, so the unique index accepts a new owner. */
export async function clearExpiredOwners(tx: Tx, seats: OwnedSeat[], at: Date): Promise<void> {
  const stale = seats.filter((s) => s.bookingId && !isTaken(s, at)).map((s) => s.id);
  if (stale.length === 0) return;
  await tx.bookingSeat.updateMany({ where: { seatId: { in: stale }, active: true }, data: { active: false } });
}

export function groupRows(seats: OwnedSeat[], at: Date): Map<string, RowState> {
  const rows = new Map<string, RowState>();
  for (const seat of seats) {
    const row = rows.get(seat.rowId) ?? { label: seat.rowLabel, section: seat.section, seats: [] };
    row.seats.push({ id: seat.id, label: seat.label, taken: isTaken(seat, at) });
    rows.set(seat.rowId, row);
  }
  return rows;
}

/** Locks a booking and the rows of its seats, then reads both fresh. */
export async function lockBooking(tx: Tx, bookingId: string) {
  // A booking's seats never change after it is created, so reading their rows first is safe.
  const rows = await tx.bookingSeat.findMany({ where: { bookingId }, select: { seat: { select: { rowId: true } } } });
  await lockRows(tx, rows.map((r) => r.seat.rowId));
  await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
  return tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { event: true, seats: { include: { seat: true } } },
  });
}
