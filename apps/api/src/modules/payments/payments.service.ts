import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { businessDate } from "../../domain/business-day.ts";
import type { PaymentStatus, RefundReason } from "../../generated/prisma/enums.ts";
import { now } from "../../lib/clock.ts";
import { db, type Tx } from "../../lib/db.ts";
import { env } from "../../lib/env.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { nextSeatVersion, publishSeats, type SeatChange, type SeatUpdate } from "../../lib/live.ts";
import { clearExpiredOwners, isTaken, lockBooking, seatsWithOwners } from "../seats/seat-store.ts";
import { webhookBody, type WebhookBody } from "./payments.validation.ts";

/** Opens a payment for a live hold. Repeating the call returns the payment that is still open. */
export async function startPayment(bookingId: string): Promise<{ ref: string; amountBdt: number }> {
  return db.$transaction(async (tx) => {
    const booking = await lockBooking(tx, bookingId);
    const at = now();
    if (booking.status === "PAID") throw new AppError(409, "ALREADY_PAID", "This booking is already paid.");
    if (booking.status !== "HELD" || booking.holdExpiresAt <= at) {
      throw new AppError(409, "HOLD_EXPIRED", "Your hold has ended. Please choose your seats again.");
    }
    const open = await tx.payment.findFirst({ where: { bookingId, status: "PENDING" } });
    if (open) return open;
    return tx.payment.create({
      data: {
        bookingId,
        ref: `PAY-${randomBytes(9).toString("base64url")}`,
        amountBdt: booking.payable / 100,
        createdAt: at,
      },
    });
  });
}

export function signWebhook(timestamp: string, rawBody: string | Buffer, secret = env.WEBHOOK_SECRET): string {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
}

/** Checks authenticity over the raw bytes, before anything is parsed or written. */
function verify(rawBody: Buffer, timestamp: string | undefined, signature: string | undefined): Date {
  const rejected = new AppError(401, "INVALID_SIGNATURE", "The webhook signature or timestamp is not valid.");
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !signature) throw rejected;
  const expected = Buffer.from(signWebhook(timestamp, rawBody));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw rejected;
  const sentAt = new Date(Number(timestamp) * 1000);
  if (Math.abs(now().getTime() - sentAt.getTime()) > env.WEBHOOK_TOLERANCE_SECONDS * 1000) throw rejected;
  return sentAt;
}

export async function receiveWebhook(
  rawBody: Buffer,
  headers: { timestamp: string | undefined; signature: string | undefined },
): Promise<{ outcome: string }> {
  const sentAt = verify(rawBody, headers.timestamp, headers.signature);
  const text = rawBody.toString("utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AppError(400, "INVALID_INPUT", "The webhook body is not JSON.");
  }
  const event = webhookBody.parse(json);

  // The state change, the ticket job and the delivery record commit together or not at all.
  // If we crash before commit the gateway retries; if we crash after it, the retry is a duplicate.
  const { outcome, update } = await db.$transaction(async (tx) => {
    const applied = await applyEvent(tx, event);
    await tx.webhookDelivery.create({
      data: {
        eventId: event.event_id,
        type: event.type,
        paymentRef: event.payment_ref,
        amountBdt: event.amount,
        rawBody: text,
        sentAt,
        receivedAt: now(),
        outcome: applied.outcome,
      },
    });
    return applied;
  });
  await publishSeats(update);
  return { outcome };
}

type Applied = { outcome: string; update: SeatUpdate | null };

async function applyEvent(tx: Tx, event: WebhookBody): Promise<Applied> {
  const found = await tx.payment.findUnique({ where: { ref: event.payment_ref }, select: { id: true, bookingId: true } });
  if (!found) return { outcome: "UNKNOWN_PAYMENT", update: null };

  const booking = await lockBooking(tx, found.bookingId);
  await tx.$queryRaw`SELECT id FROM payments WHERE id = ${found.id}::uuid FOR UPDATE`;
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: found.id } });
  const at = now();

  const settle = (status: PaymentStatus, problem: string | null = null) =>
    tx.payment.update({ where: { id: payment.id }, data: { status, problem, settledAt: at } });

  const refundInFull = async (reason: RefundReason, problem: string): Promise<Applied> => {
    await settle("REFUND_DUE", problem);
    await tx.refund.create({
      data: {
        bookingId: booking.id,
        paymentId: payment.id,
        eventId: booking.eventId,
        reason,
        amount: payment.amountBdt * 100,
        createdAt: at,
        refundOn: businessDate(at, booking.event.timezone),
      },
    });
    return { outcome: reason, update: null };
  };

  if (event.type === "payment.failed") {
    // A failure can only close an open payment. It never undoes a success that arrived first.
    if (payment.status !== "PENDING") return { outcome: "IGNORED", update: null };
    await settle("FAILED");
    return { outcome: "FAILED", update: null };
  }

  // payment.succeeded. It also wins over an earlier "failed": the money did move.
  if (payment.status === "SUCCEEDED" || payment.status === "REFUND_DUE") return { outcome: "DUPLICATE", update: null };
  if (event.amount !== payment.amountBdt) {
    await settle("AMOUNT_MISMATCH", `Gateway reported ${event.amount} BDT, but ${payment.amountBdt} BDT is payable.`);
    return { outcome: "AMOUNT_MISMATCH", update: null };
  }

  switch (booking.status) {
    case "PAID":
    case "CANCELLED":
      return refundInFull("DUPLICATE_PAYMENT", "The booking was already paid by another payment.");
    case "RELEASED":
      await tx.booking.update({ where: { id: booking.id }, data: { status: "REFUND_DUE" } });
      return refundInFull("HOLD_RELEASED", "The customer gave up the seats before the payment arrived.");
    case "REFUND_DUE":
      return refundInFull("SEATS_SOLD_TO_OTHERS", "The hold had expired and the seats belong to someone else.");
  }

  // HELD or EXPIRED. Decision D3: a late payment still gets the seats if all of them are free.
  const mine = new Set(booking.seats.map((s) => s.seatId));
  const rowIds = [...new Set(booking.seats.map((s) => s.seat.rowId))];
  const seats = (await seatsWithOwners(tx, { rowIds })).filter((s) => mine.has(s.id));
  const isLate = booking.status === "EXPIRED" || booking.holdExpiresAt <= at;
  if (isLate && booking.status === "HELD") {
    await tx.booking.update({ where: { id: booking.id }, data: { status: "EXPIRED" } });
  }

  const lost = seats.filter((s) => s.bookingId !== booking.id && isTaken(s, at)).map((s) => s.label);
  if (lost.length > 0) {
    const freed = booking.seats.filter((s) => s.active).map((s) => s.seatId);
    await tx.bookingSeat.updateMany({ where: { bookingId: booking.id, active: true }, data: { active: false } });
    await tx.booking.update({ where: { id: booking.id }, data: { status: "REFUND_DUE" } });
    const refunded = await refundInFull(
      "SEATS_SOLD_TO_OTHERS",
      `Paid after the hold expired. ${lost.join(", ")} already belong to someone else.`,
    );
    return { ...refunded, update: await seatUpdate(tx, booking.eventId, freed, "FREE") };
  }

  if (isLate) await clearExpiredOwners(tx, seats, at);
  const paidOn = businessDate(at, booking.event.timezone);
  await tx.bookingSeat.updateMany({ where: { bookingId: booking.id }, data: { active: true, soldOn: paidOn } });
  await tx.booking.update({ where: { id: booking.id }, data: { status: "PAID", paidAt: at, paidOn } });
  await settle("SUCCEEDED");
  await tx.outboxJob.create({ data: { kind: "ISSUE_TICKETS", bookingId: booking.id, createdAt: at } });
  return { outcome: isLate ? "PAID_LATE" : "PAID", update: await seatUpdate(tx, booking.eventId, [...mine], "SOLD") };
}

async function seatUpdate(tx: Tx, eventId: string, ids: string[], status: SeatChange["status"]): Promise<SeatUpdate | null> {
  if (ids.length === 0) return null;
  const version = await nextSeatVersion(tx, eventId);
  return { type: "seats", eventId, version, changes: ids.map((id) => ({ id, status })) };
}

export async function gatewayPayment(ref: string, userId: string) {
  const payment = await db.payment.findFirst({
    where: { ref, booking: { userId } },
    select: { ref: true, amountBdt: true, bookingId: true, status: true },
  });
  if (!payment) throw notFound("Payment");
  return payment;
}
