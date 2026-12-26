import { businessDate } from "../../domain/business-day.ts";
import { percentOf, priceBooking, refundPercentBps, type CouponResult, type RefundTier } from "../../domain/pricing.ts";
import type { BookingStatus } from "../../generated/prisma/enums.ts";
import { now } from "../../lib/clock.ts";
import { db } from "../../lib/db.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { nextSeatVersion, publishSeats, type SeatUpdate } from "../../lib/live.ts";
import { lockBooking } from "../seats/seat-store.ts";

/** Someone else's booking looks exactly like one that does not exist. */
export async function requireOwnBooking(bookingId: string, userId: string): Promise<void> {
  const booking = await db.booking.findFirst({ where: { id: bookingId, userId }, select: { id: true } });
  if (!booking) throw notFound("Booking");
}

function visibleStatus(booking: { status: BookingStatus; holdExpiresAt: Date }, at: Date): BookingStatus {
  return booking.status === "HELD" && booking.holdExpiresAt <= at ? "EXPIRED" : booking.status;
}

export async function getBooking(bookingId: string) {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: {
      event: { include: { promotions: true } },
      seats: { include: { ticket: true, seat: { include: { section: true, row: true } } } },
      payments: { orderBy: { createdAt: "desc" } },
      refunds: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!booking) throw notFound("Booking");
  const at = now();
  const { event } = booking;
  const refundBps = refundPercentBps(event.refundTiers as unknown as RefundTier[], event.startsAt, at);
  const pricedSeats = booking.seats.map((s) => ({
    id: s.seatId,
    section: s.seat.section.name,
    rowOrder: s.seat.row.sortOrder,
    number: s.seat.number,
    price: s.price,
  }));
  const coupon: CouponResult = priceBooking(pricedSeats, event.promotions, booking.couponCode, booking.heldAt, event).coupon;

  return {
    id: booking.id,
    status: visibleStatus(booking, at),
    event: {
      id: event.id,
      name: event.name,
      venueName: event.venueName,
      startsAt: event.startsAt,
      timezone: event.timezone,
    },
    heldAt: booking.heldAt,
    holdExpiresAt: booking.holdExpiresAt,
    paidAt: booking.paidAt,
    price: {
      gross: booking.gross,
      earlyBird: booking.earlyBird,
      subtotal: booking.subtotal,
      discount: booking.discount,
      discountName: event.promotions.find((p) => p.code === booking.discountCode)?.name ?? null,
      serviceFee: booking.serviceFee,
      vat: booking.vat,
      payable: booking.payable,
    },
    couponCode: booking.couponCode,
    coupon,
    seats: booking.seats
      .sort((a, b) => a.seat.row.sortOrder - b.seat.row.sortOrder || a.seat.number - b.seat.number)
      .map((s) => ({
        id: s.seatId,
        label: s.seat.label,
        section: s.seat.section.name,
        price: s.price,
        netPrice: s.netPrice,
        cancelledAt: s.cancelledAt,
        refundAmount: s.refundAmount,
        refundIfCancelledNow: booking.status === "PAID" && s.active ? percentOf(s.netPrice, refundBps) : null,
        ticketCode: s.active ? (s.ticket?.code ?? null) : null,
      })),
    refundPercent: refundBps / 100,
    payment: booking.payments[0]
      ? { ref: booking.payments[0].ref, status: booking.payments[0].status, amountBdt: booking.payments[0].amountBdt }
      : null,
    refunds: booking.refunds.map((r) => ({ id: r.id, reason: r.reason, amount: r.amount, createdAt: r.createdAt })),
  };
}

export async function listBookings(userId: string) {
  const at = now();
  const bookings = await db.booking.findMany({
    where: { userId },
    orderBy: { heldAt: "desc" },
    take: 50,
    include: { event: { select: { name: true, startsAt: true, timezone: true } }, seats: { include: { seat: { select: { label: true } } } } },
  });
  return bookings.map((b) => ({
    id: b.id,
    status: visibleStatus(b, at),
    eventName: b.event.name,
    startsAt: b.event.startsAt,
    timezone: b.event.timezone,
    seats: b.seats.map((s) => s.seat.label).sort((x, y) => x.localeCompare(y, "en", { numeric: true })),
    payable: b.payable,
    holdExpiresAt: b.holdExpiresAt,
  }));
}

/** Applies or removes a coupon on a live hold. The price is still computed for the moment of the hold. */
export async function setCoupon(bookingId: string, couponCode: string | null): Promise<void> {
  await db.$transaction(async (tx) => {
    const booking = await lockBooking(tx, bookingId);
    if (visibleStatus(booking, now()) !== "HELD") {
      throw new AppError(409, "HOLD_EXPIRED", "Your hold has ended. Please choose your seats again.");
    }
    const open = await tx.payment.count({ where: { bookingId, status: { notIn: ["FAILED"] } } });
    if (open > 0) throw new AppError(409, "PAYMENT_STARTED", "The coupon cannot change after payment has started.");
    const [promotions, rows, sections] = await Promise.all([
      tx.promotion.findMany({ where: { eventId: booking.eventId } }),
      tx.seatRow.findMany({ where: { id: { in: booking.seats.map((s) => s.seat.rowId) } } }),
      tx.section.findMany({ where: { eventId: booking.eventId } }),
    ]);
    const seats = booking.seats.map((s) => ({
      id: s.seatId,
      section: sections.find((x) => x.id === s.sectionId)!.name,
      rowOrder: rows.find((r) => r.id === s.seat.rowId)!.sortOrder,
      number: s.seat.number,
      price: s.price,
    }));
    const { seats: netPrices, coupon: _coupon, ...amounts } = priceBooking(seats, promotions, couponCode, booking.heldAt, booking.event);
    await tx.booking.update({ where: { id: bookingId }, data: { ...amounts, couponCode } });
    for (const s of netPrices) {
      await tx.bookingSeat.update({
        where: { bookingId_seatId: { bookingId, seatId: s.id } },
        data: { netPrice: s.netPrice },
      });
    }
  });
}

/** Cancels some or all seats of a paid booking and puts them back on sale. */
export async function cancelSeats(bookingId: string, seatIds: string[]): Promise<void> {
  const update = await db.$transaction(async (tx): Promise<SeatUpdate> => {
    const booking = await lockBooking(tx, bookingId);
    if (booking.status !== "PAID") throw new AppError(409, "NOT_PAID", "Only a paid booking can be cancelled.");
    const wanted = new Set(seatIds);
    const cancelled = booking.seats.filter((s) => wanted.has(s.seatId) && s.active);
    if (cancelled.length !== wanted.size) {
      throw new AppError(409, "SEATS_NOT_ACTIVE", "Some of these seats are already cancelled or not in this booking.");
    }
    const at = now();
    const { event } = booking;
    const bps = refundPercentBps(event.refundTiers as unknown as RefundTier[], event.startsAt, at);
    let total = 0;
    for (const seat of cancelled) {
      const refundAmount = percentOf(seat.netPrice, bps);
      total += refundAmount;
      await tx.bookingSeat.update({ where: { id: seat.id }, data: { active: false, cancelledAt: at, refundAmount } });
    }
    await tx.refund.create({
      data: {
        bookingId,
        eventId: event.id,
        reason: "CUSTOMER_CANCELLED",
        amount: total,
        createdAt: at,
        refundOn: businessDate(at, event.timezone),
      },
    });
    if (booking.seats.filter((s) => s.active).length === cancelled.length) {
      await tx.booking.update({ where: { id: bookingId }, data: { status: "CANCELLED" } });
    }
    const version = await nextSeatVersion(tx, event.id);
    return { type: "seats", eventId: event.id, version, changes: cancelled.map((s) => ({ id: s.seatId, status: "FREE" })) };
  });
  await publishSeats(update);
}
