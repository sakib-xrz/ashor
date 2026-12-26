import { randomUUID } from "node:crypto";
import { businessDate } from "../domain/business-day.ts";
import { priceBooking } from "../domain/pricing.ts";
import { db } from "../lib/db.ts";
import { hashPassword } from "../modules/auth/auth.service.ts";

export const DEMO_PASSWORD = "password123";
export const DEMO_USERS = {
  customer: { email: "customer@example.com", name: "Test Customer", role: "CUSTOMER" },
  organizer: { email: "organizer@example.com", name: "Test Organizer", role: "ORGANIZER" },
} as const;

/** Appendix B. Times are UTC; prices are deliberately absent because the engine computes them. */
export const SEED_BOOKINGS = [
  { name: "B1", at: "2026-12-30T17:45:00Z", seats: ["A-1", "A-2"], coupon: null },
  { name: "B2", at: "2026-12-30T18:15:00Z", seats: ["C-1", "C-2", "C-3", "C-4"], coupon: "STAGE15" },
  { name: "B3", at: "2026-12-31T17:59:59Z", seats: ["G-1", "G-2", "G-3"], coupon: "STAGE15" },
  { name: "B4", at: "2026-12-31T18:00:00Z", seats: ["G-4", "G-5", "G-6"], coupon: "STAGE15" },
  { name: "B5", at: "2027-01-09T18:00:00Z", seats: ["D-5", "D-6", "D-7", "H-8"], coupon: "STAGE15" },
  { name: "B6", at: "2027-01-10T06:30:00Z", seats: ["A-3", "A-4", "A-5", "A-6", "A-7", "A-8"], coupon: null },
];

export async function ensureUser(user: { email: string; name: string; role: "CUSTOMER" | "ORGANIZER" }) {
  const existing = await db.user.findUnique({ where: { email: user.email } });
  return existing ?? db.user.create({ data: { ...user, passwordHash: await hashPassword(DEMO_PASSWORD) } });
}

/** Writes the Appendix B bookings as already paid. */
export async function createSeedBookings(eventId: string, userId: string): Promise<Record<string, string>> {
  const [event, user] = await Promise.all([
    db.event.findUniqueOrThrow({ where: { id: eventId }, include: { promotions: true } }),
    db.user.findUniqueOrThrow({ where: { id: userId } }),
  ]);
  const ids: Record<string, string> = {};
  for (const seed of SEED_BOOKINGS) {
    const at = new Date(seed.at);
    const found = await db.seat.findMany({
      where: { eventId, label: { in: seed.seats } },
      include: { section: true, row: true },
    });
    const { seats, coupon: _coupon, ...amounts } = priceBooking(
      found.map((s) => ({ id: s.id, section: s.section.name, rowOrder: s.row.sortOrder, number: s.number, price: s.section.price })),
      event.promotions,
      seed.coupon,
      at,
      event,
    );
    const paidOn = businessDate(at, event.timezone);
    const id = randomUUID();
    ids[seed.name] = id;
    await db.$transaction([
      db.booking.create({
        data: {
          id,
          eventId,
          userId,
          customerEmail: user.email,
          idempotencyKey: `seed-${eventId}-${seed.name}`,
          requestHash: "seed",
          status: "PAID",
          heldAt: at,
          holdExpiresAt: new Date(at.getTime() + event.holdSeconds * 1000),
          couponCode: seed.coupon,
          paidAt: at,
          paidOn,
          ...amounts,
        },
      }),
      db.bookingSeat.createMany({
        data: seats.map((s) => ({
          bookingId: id,
          seatId: s.id,
          eventId,
          sectionId: found.find((f) => f.id === s.id)!.sectionId,
          price: s.price,
          netPrice: s.netPrice,
          soldOn: paidOn,
        })),
      }),
      db.payment.create({
        data: { bookingId: id, ref: `PAY-SEED-${id}`, amountBdt: amounts.payable / 100, status: "SUCCEEDED", createdAt: at, settledAt: at },
      }),
      db.outboxJob.create({ data: { kind: "ISSUE_TICKETS", bookingId: id, createdAt: at } }),
    ]);
  }
  return ids;
}
