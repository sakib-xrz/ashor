/**
 * Creates one large, past event with many paid bookings: npm run bulk:create [-- count]
 * Prices come from the real pricing engine; rows are written in batches as JSON recordsets.
 */
import { randomUUID } from "node:crypto";
import { businessDate } from "../domain/business-day.ts";
import { percentOf, priceBooking, type PricedSeat } from "../domain/pricing.ts";
import { db } from "../lib/db.ts";
import { redis } from "../lib/redis.ts";
import { DEMO_USERS, ensureUser } from "./seed-data.ts";

const BATCH = 2_500;
const CUSTOMERS = 20_000;
const SALE_DAYS = 90;
const count = Number(process.argv[2] ?? 200_000);

/** A small seeded generator, so every run creates the same data. */
let state = 42;
function random(): number {
  state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
  return state / 4_294_967_296;
}

const slug = `bulk-${count}`;
if (await db.event.findUnique({ where: { slug } })) {
  console.log(`The event "${slug}" already exists. Nothing to do.`);
  process.exit(0);
}

const startedAt = Date.now();
const organizer = await ensureUser(DEMO_USERS.organizer);
const startsAt = new Date("2026-12-01T19:00:00+06:00");
const seatsPerRow = 100;
// About 2.5 seats per booking, plus room so that the hall is not full.
const rowCount = Math.ceil((count * 3.2) / seatsPerRow / 4) * 4;
const event = await db.event.create({
  data: {
    slug, name: `Load test, ${count.toLocaleString("en")} bookings`, venueName: "National Stadium", organizerId: organizer.id,
    startsAt, timezone: "Asia/Dhaka", maxSeatsPerBooking: 6, holdSeconds: 480,
    serviceFeeBps: 250, serviceFeeMin: 4_000, serviceFeeMax: 15_000, vatBps: 500, refundTiers: [{ minHoursBefore: 24, percentBps: 5_000 }],
    promotions: { create: { code: "P2", name: "Group discount", kind: "BOOKING_PERCENT", percentBps: 800, minSeats: 4, priority: 1 } },
    sections: {
      create: ["North", "East", "South", "West"].map((name, i) => ({
        name, price: 100_000 + i * 50_000, capacity: (rowCount / 4) * seatsPerRow, sortOrder: i,
      })),
    },
  },
  include: { promotions: true, sections: { orderBy: { sortOrder: "asc" } } },
});
const eventId = event.id;
const rows = Array.from({ length: rowCount }, (_, i) => {
  const section = event.sections[i % 4]!;
  return { id: randomUUID(), eventId, sectionId: section.id, label: `${section.name[0]}${Math.floor(i / 4) + 1}`, sortOrder: i };
});
await db.seatRow.createMany({ data: rows });
await db.$executeRaw`
  INSERT INTO seats (id, event_id, section_id, row_id, number, label)
  SELECT gen_random_uuid(), r.event_id, r.section_id, r.id, n, r.label || '-' || n
  FROM seat_rows r CROSS JOIN generate_series(1, ${seatsPerRow}::int) AS n
  WHERE r.event_id = ${eventId}::uuid`;
console.log(`Created ${(rowCount * seatsPerRow).toLocaleString("en")} seats.`);

type BulkSeat = PricedSeat & { sectionId: string };
/** Reads the seats of a few rows at a time, in order, so memory stays small. */
async function* seatsInOrder(): AsyncGenerator<BulkSeat> {
  for (let from = 0; from < rowCount; from += 100) {
    yield* await db.$queryRaw<BulkSeat[]>`
      SELECT s.id, c.name AS section, r.sort_order AS "rowOrder", s.number, c.price, c.id AS "sectionId"
      FROM seat_rows r JOIN seats s ON s.row_id = r.id JOIN sections c ON c.id = r.section_id
      WHERE r.id = ANY(${rows.slice(from, from + 100).map((r) => r.id)}::uuid[])
      ORDER BY r.sort_order, s.number`;
  }
}
const seats = seatsInOrder();

const customers = await db.user.createManyAndReturn({
  data: Array.from({ length: CUSTOMERS }, (_, i) => ({ email: `${slug}-buyer${i + 1}@example.com`, name: `Buyer ${i + 1}`, passwordHash: "disabled:" })),
  select: { id: true, email: true },
});

for (let done = 0; done < count; done += BATCH) {
  const bookings: object[] = [];
  const bookingSeats: object[] = [];
  const refunds: object[] = [];
  for (let i = done; i < Math.min(done + BATCH, count); i++) {
    const size = 1 + Math.floor(random() * 4);
    const chosen: BulkSeat[] = [];
    while (chosen.length < size) chosen.push((await seats.next()).value as BulkSeat);
    // Sales grow towards the event day.
    const heldAt = new Date(startsAt.getTime() - 86_400_000 * (2 + SALE_DAYS * (1 - Math.sqrt(random()))) - Math.floor(random() * 3_600_000));
    const paidAt = new Date(heldAt.getTime() + 60_000);
    const paidOn = businessDate(paidAt, event.timezone);
    const customer = customers[Math.floor(random() * customers.length)]!;
    const { seats: netPrices, coupon: _coupon, ...amounts } = priceBooking(chosen, event.promotions, null, heldAt, event);
    const id = randomUUID();
    const isCancelled = random() < 0.03;
    bookings.push({
      id, event_id: eventId, user_id: customer.id, customer_email: customer.email, status: isCancelled ? "CANCELLED" : "PAID",
      idempotency_key: `bulk-${id}`, request_hash: "bulk", held_at: heldAt, hold_expires_at: new Date(heldAt.getTime() + 480_000),
      gross: amounts.gross, early_bird: amounts.earlyBird, subtotal: amounts.subtotal, discount: amounts.discount, discount_code: amounts.discountCode,
      service_fee: amounts.serviceFee, vat: amounts.vat, payable: amounts.payable, paid_at: paidAt, paid_on: paidOn,
    });
    const cancelledAt = isCancelled ? new Date(paidAt.getTime() + 3_600_000) : null;
    for (const seat of netPrices) {
      bookingSeats.push({
        id: randomUUID(), booking_id: id, seat_id: seat.id, event_id: eventId, section_id: chosen.find((s) => s.id === seat.id)!.sectionId,
        price: seat.price, net_price: seat.netPrice, active: !isCancelled, sold_on: paidOn, cancelled_at: cancelledAt,
        refund_amount: isCancelled ? percentOf(seat.netPrice, 5_000) : null,
      });
    }
    if (cancelledAt) {
      refunds.push({
        id: randomUUID(), booking_id: id, event_id: eventId, reason: "CUSTOMER_CANCELLED", created_at: cancelledAt,
        amount: netPrices.reduce((sum, s) => sum + percentOf(s.netPrice, 5_000), 0), refund_on: businessDate(cancelledAt, event.timezone),
      });
    }
  }
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO bookings SELECT * FROM jsonb_populate_recordset(null::bookings, ${JSON.stringify(bookings)}::jsonb)`;
    await tx.$executeRaw`INSERT INTO booking_seats SELECT * FROM jsonb_populate_recordset(null::booking_seats, ${JSON.stringify(bookingSeats)}::jsonb)`;
    await tx.$executeRaw`INSERT INTO refunds SELECT * FROM jsonb_populate_recordset(null::refunds, ${JSON.stringify(refunds)}::jsonb)`;
  });
  if ((done / BATCH) % 20 === 19) console.log(`${(done + BATCH).toLocaleString("en")} bookings...`);
}
await db.$executeRawUnsafe("VACUUM ANALYZE bookings, booking_seats, refunds, seats, users");
console.log(`Created ${count.toLocaleString("en")} paid bookings in ${((Date.now() - startedAt) / 1000).toFixed(0)} s. Event id: ${eventId}`);
await db.$disconnect();
redis.disconnect();
