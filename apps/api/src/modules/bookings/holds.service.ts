import { createHash } from "node:crypto";
import { priceBooking } from "../../domain/pricing.ts";
import { freeRuns, hasCompliantSelection, newLonelySeats, type RowState, type Violation } from "../../domain/seat-rules.ts";
import { now } from "../../lib/clock.ts";
import { db, isUniqueViolation, type Tx } from "../../lib/db.ts";
import { env } from "../../lib/env.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { nextSeatVersion, publishSeats, type SeatUpdate } from "../../lib/live.ts";
import { limitPerMinute } from "../../lib/rate-limit.ts";
import { clearExpiredOwners, groupRows, isTaken, lockBooking, lockRows, seatsWithOwners, type OwnedSeat } from "../seats/seat-store.ts";

export interface HoldRequest {
  user: { id: string; email: string };
  eventId: string;
  seatIds: string[];
  couponCode: string | null;
  idempotencyKey: string;
}

/** Holds every requested seat or none. Returns the booking id; the same key returns the same booking. */
export async function createHold(request: HoldRequest): Promise<{ bookingId: string }> {
  const seatIds = [...new Set(request.seatIds)].sort();
  const requestHash = createHash("sha256")
    .update(JSON.stringify([request.eventId, seatIds, request.couponCode]))
    .digest("hex");

  const replay = async (client: Tx) => {
    const existing = await client.booking.findUnique({
      where: { userId_idempotencyKey: { userId: request.user.id, idempotencyKey: request.idempotencyKey } },
      select: { id: true, requestHash: true },
    });
    if (existing && existing.requestHash !== requestHash) {
      throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request.");
    }
    return existing ? { bookingId: existing.id } : null;
  };

  const earlier = await replay(db);
  if (earlier) return earlier;
  await limitPerMinute(`holds:${request.user.id}`, env.HOLD_LIMIT_PER_MINUTE, "Too many holds. Please wait a minute.");

  const event = await db.event.findUnique({ where: { id: request.eventId }, include: { promotions: true } });
  if (!event) throw notFound("Event");
  const requested = await db.seat.findMany({
    where: { id: { in: seatIds }, eventId: event.id },
    select: { id: true, rowId: true },
  });

  let result: { bookingId: string; update: SeatUpdate | null };
  try {
    result = await db.$transaction(async (tx) => {
      const rowIds = [...new Set(requested.map((s) => s.rowId))];
      await lockRows(tx, rowIds);

      // A double click may have waited for the lock while the first click committed.
      const first = await replay(tx);
      if (first) return { ...first, update: null };

      const at = now();
      if (at >= event.startsAt) throw new AppError(409, "EVENT_STARTED", "This event has already started.");

      const rowSeats = await seatsWithOwners(tx, { rowIds });
      const selected = rowSeats.filter((s) => seatIds.includes(s.id));
      await checkSelection(tx, { seatIds, selected, rowSeats, at, maxSeats: event.maxSeatsPerBooking });
      await clearExpiredOwners(tx, selected, at);

      const price = priceBooking(selected, event.promotions, request.couponCode, at, event);
      const expiresAt = new Date(at.getTime() + event.holdSeconds * 1000);
      const { seats: netPrices, coupon: _coupon, ...amounts } = price;
      const booking = await tx.booking.create({
        data: {
          ...amounts,
          eventId: event.id,
          userId: request.user.id,
          customerEmail: request.user.email,
          idempotencyKey: request.idempotencyKey,
          requestHash,
          couponCode: request.couponCode,
          heldAt: at,
          holdExpiresAt: expiresAt,
        },
        select: { id: true },
      });
      const sectionOf = new Map(selected.map((s) => [s.id, s.sectionId]));
      await tx.bookingSeat.createMany({
        data: netPrices.map((s) => ({
          bookingId: booking.id,
          seatId: s.id,
          eventId: event.id,
          sectionId: sectionOf.get(s.id)!,
          price: s.price,
          netPrice: s.netPrice,
        })),
      });
      const version = await nextSeatVersion(tx, event.id);
      const changes = seatIds.map((id) => ({ id, status: "HELD" as const, until: expiresAt.toISOString() }));
      return { bookingId: booking.id, update: { type: "seats", eventId: event.id, version, changes } };
    });
  } catch (error) {
    // The same key sent twice for seats in different rows is not serialized by the row locks,
    // so the unique index on (user_id, idempotency_key) decides.
    if (!isUniqueViolation(error)) throw error;
    const first = await replay(db);
    if (!first) throw error;
    return first;
  }
  await publishSeats(result.update);
  return { bookingId: result.bookingId };
}

interface Selection {
  seatIds: string[];
  selected: OwnedSeat[];
  rowSeats: OwnedSeat[];
  at: Date;
  maxSeats: number;
}

/** Collects every violation before failing, so the customer can fix the selection in one go. */
async function checkSelection(tx: Tx, { seatIds, selected, rowSeats, at, maxSeats }: Selection): Promise<void> {
  const violations: Violation[] = [];

  const known = new Set(selected.map((s) => s.id));
  const unknown = seatIds.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    violations.push({ ruleId: "UNKNOWN_SEAT", seats: unknown, message: "Some seats do not belong to this event." });
  }
  if (seatIds.length > maxSeats) {
    violations.push({
      ruleId: "MAX_SEATS",
      seats: selected.map((s) => s.label),
      message: `A booking can have at most ${maxSeats} seats. You selected ${seatIds.length}.`,
    });
  }

  const taken = selected.filter((s) => isTaken(s, at)).map((s) => s.label);
  if (taken.length > 0) {
    violations.push({
      ruleId: "SEAT_TAKEN",
      seats: taken,
      message: `${taken.join(", ")} ${taken.length === 1 ? "is" : "are"} already taken.`,
    });
  }

  const lonelyBySection = new Map<string, { seats: string[]; rows: RowState[] }>();
  for (const [rowId, row] of groupRows(rowSeats, at)) {
    const lonely = newLonelySeats(row, known);
    if (lonely.length === 0) continue;
    const sectionId = rowSeats.find((s) => s.rowId === rowId)!.sectionId;
    const entry = lonelyBySection.get(sectionId) ?? { seats: [], rows: [] };
    entry.seats.push(...lonely);
    lonelyBySection.set(sectionId, entry);
  }
  for (const [sectionId, { seats }] of lonelyBySection) {
    const count = selected.filter((s) => s.sectionId === sectionId).length;
    if (await isLastResort(tx, sectionId, count, at)) continue;
    violations.push({
      ruleId: "LONELY_SEAT",
      seats,
      message: `This would leave ${seats.join(" and ")} alone. Move your selection so no single seat is left.`,
    });
  }

  if (violations.length === 0) return;
  if (taken.length > 0) throw new AppError(409, "SEATS_TAKEN", violations.find((v) => v.ruleId === "SEAT_TAKEN")!.message, violations);
  throw new AppError(422, "SELECTION_NOT_ALLOWED", violations[0]!.message, violations);
}

/**
 * Decision D2: the lonely-seat rule steers customers to better seats; it must not refuse the last sale.
 * It is waived when no selection of this size in the same section could satisfy it.
 */
async function isLastResort(tx: Tx, sectionId: string, count: number, at: Date): Promise<boolean> {
  const rows = groupRows(await seatsWithOwners(tx, { sectionId }), at);
  const runs = [...rows.values()].flatMap((row) => freeRuns(row.seats.map((s) => s.taken)));
  return !hasCompliantSelection(runs, count);
}

/** The customer gives up a hold. Safe to repeat. */
export async function releaseHold(bookingId: string): Promise<void> {
  await endHold(bookingId, "RELEASED");
}

async function endHold(bookingId: string, status: "RELEASED" | "EXPIRED"): Promise<void> {
  const update = await db.$transaction(async (tx): Promise<SeatUpdate | null> => {
    const booking = await lockBooking(tx, bookingId);
    const expired = booking.holdExpiresAt <= now();
    if (booking.status !== "HELD" || (status === "EXPIRED" && !expired)) {
      if (status === "RELEASED" && booking.status === "PAID") {
        throw new AppError(409, "ALREADY_PAID", "This booking is already paid. Cancel its seats instead.");
      }
      return null;
    }
    const freed = booking.seats.filter((s) => s.active).map((s) => s.seatId);
    await tx.booking.update({ where: { id: bookingId }, data: { status: expired ? "EXPIRED" : status } });
    await tx.bookingSeat.updateMany({ where: { bookingId, active: true }, data: { active: false } });
    if (freed.length === 0) return null;
    const version = await nextSeatVersion(tx, booking.eventId);
    return { type: "seats", eventId: booking.eventId, version, changes: freed.map((id) => ({ id, status: "FREE" })) };
  });
  await publishSeats(update);
}

/** Housekeeping only: expired holds are already free for everyone before this runs. */
export async function sweepExpiredHolds(limit = 200): Promise<number> {
  const expired = await db.booking.findMany({
    where: { status: "HELD", holdExpiresAt: { lte: now() } },
    orderBy: { holdExpiresAt: "asc" },
    select: { id: true },
    take: limit,
  });
  for (const { id } of expired) await endHold(id, "EXPIRED");
  return expired.length;
}
