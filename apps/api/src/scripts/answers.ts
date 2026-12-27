/**
 * Prints the answers for ANSWERS.md by running the real code on a fresh venue: npm run answers
 * Everything it creates is removed at the end.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { businessDay } from "../domain/business-day.ts";
import { percentOf } from "../domain/pricing.ts";
import { newLonelySeats, type RowState } from "../domain/seat-rules.ts";
import { setClock } from "../lib/clock.ts";
import { db } from "../lib/db.ts";
import { redis } from "../lib/redis.ts";
import { cancelSeats, getBooking } from "../modules/bookings/bookings.service.ts";
import { signWebhook } from "../modules/payments/payments.service.ts";
import { revenueByDay, salesBySection } from "../modules/organizer/organizer.service.ts";
import { createVenue } from "../modules/venues/venues.service.ts";
import { venueFile } from "../modules/venues/venues.validation.ts";
import { createSeedBookings, SEED_BOOKINGS } from "./seed-data.ts";

const bdt = (poisha: number) => (poisha / 100).toFixed(2);
const user = await db.user.create({ data: { email: `${randomUUID()}@answers.test`, name: "Answers", passwordHash: "x:y" } });
const venue = venueFile.parse(JSON.parse(readFileSync("venues/dhaka-winter-concert.json", "utf8")));
const { id: eventId } = await createVenue({ ...venue, slug: randomUUID() }, user.id);
const range = { from: "2026-12-30", to: "2027-01-12" };
try {
  const ids = await createSeedBookings(eventId, user.id);
  const bookings = await Promise.all(SEED_BOOKINGS.map(async (s) => ({ ...s, result: await getBooking(ids[s.name]!) })));

  console.log("Q1. Payable");
  for (const { name, result } of bookings) {
    const p = result.price;
    console.log(`  ${name}  gross ${bdt(p.gross)}, early bird ${bdt(p.earlyBird)}, subtotal ${bdt(p.subtotal)}, discount ${bdt(p.discount)} (${p.discountName ?? "none"}), fee ${bdt(p.serviceFee)}, VAT ${bdt(p.vat)}, payable ${bdt(p.payable)}, coupon ${result.coupon}`);
  }
  console.log(`  Total ${bdt(bookings.reduce((sum, b) => sum + b.result.price.payable, 0))}`);

  console.log("Q2. Revenue per business day in Asia/Dhaka");
  const { days } = await revenueByDay(eventId, range);
  for (const d of days.filter((d) => d.bookings)) console.log(`  ${d.day}  ${bdt(d.revenue)}  (${d.bookings})`);
  const moved = SEED_BOOKINGS.filter((s) => businessDay(new Date(s.at), "UTC") !== businessDay(new Date(s.at), "Asia/Dhaka"));
  for (const m of moved) console.log(`  ${m.name}: UTC says ${businessDay(new Date(m.at), "UTC")}, Dhaka says ${businessDay(new Date(m.at), "Asia/Dhaka")}`);

  console.log("Q3. B5 step by step");
  const b5 = bookings.find((b) => b.name === "B5")!.result;
  const net = b5.price.subtotal - b5.price.discount;
  console.log(`  held at ${businessDay(b5.heldAt, "Asia/Dhaka")} 00:00 Dhaka`);
  console.log(`  8% of ${bdt(b5.price.subtotal)} = ${(b5.price.subtotal * 0.08) / 100} -> ${bdt(b5.price.discount)}; after discount ${bdt(net)}`);
  console.log(`  2.5% of ${bdt(net)} = ${(net * 0.025) / 100} -> ${bdt(percentOf(net, 250))}, limited to ${bdt(b5.price.serviceFee)}`);
  console.log(`  5% of ${bdt(net + b5.price.serviceFee)} = ${((net + b5.price.serviceFee) * 0.05) / 100} -> ${bdt(b5.price.vat)}`);
  console.log(`  ${bdt(net + b5.price.serviceFee + b5.price.vat)} -> payable ${bdt(b5.price.payable)}`);

  console.log("Q4. B2 cancels C-3 and C-4 at 2027-01-12T13:00:01Z");
  setClock("2027-01-12T13:00:01Z");
  const b2 = bookings.find((b) => b.name === "B2")!.result;
  await cancelSeats(b2.id, b2.seats.filter((s) => ["C-3", "C-4"].includes(s.label)).map((s) => s.id));
  const after = await getBooking(b2.id);
  for (const s of after.seats) console.log(`  ${s.label}  net ${bdt(s.netPrice)}  refund ${s.refundAmount === null ? "-" : bdt(s.refundAmount)}`);
  console.log(`  Tier ${after.refundPercent}%, refund ${bdt(after.refunds[0]!.amount)}`);

  console.log("Q5. Occupancy after Q4");
  for (const s of await salesBySection(eventId, range)) console.log(`  ${s.section}  ${s.sold}/${s.capacity} = ${s.occupancy.toFixed(2)}%`);

  console.log("Q6. Fewest seats sold in a row of 12 before nobody can buy a single seat");
  const stuck = fewestUntilStuck(12);
  console.log(`  ${stuck.sold.length} seats: ${stuck.sold.join(", ")} (checked all ${stuck.states} arrangements reachable by single sales)`);

  console.log("Q7. Signature");
  const example = (id: string, type: string, amount: number) => `{"event_id":"evt_${id}","type":"${type}","payment_ref":"PAY-${id}","amount":${amount}}`;
  console.log(`  first example  ${signWebhook("1798700000", example("1001", "payment.succeeded", 7220), "whsec_fullstack_test")}`);
  console.log(`  second example ${signWebhook("1798700300", example("1002", "payment.failed", 4060), "whsec_fullstack_test")}`);
} finally {
  setClock(null);
  await db.refund.deleteMany({ where: { eventId } });
  await db.payment.deleteMany({ where: { booking: { eventId } } });
  await db.outboxJob.deleteMany({ where: { bookingId: { in: (await db.booking.findMany({ where: { eventId }, select: { id: true } })).map((b) => b.id) } } });
  await db.ticket.deleteMany({ where: { bookingSeat: { eventId } } });
  await db.bookingSeat.deleteMany({ where: { eventId } });
  await db.booking.deleteMany({ where: { eventId } });
  await db.event.delete({ where: { id: eventId } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
  redis.disconnect();
}

/** Breadth-first over sold/free patterns, one single-seat sale at a time, with the rule the API uses. */
function fewestUntilStuck(length: number): { sold: number[]; states: number } {
  const rowOf = (mask: number): RowState => ({
    label: "C", section: "GOLD",
    seats: Array.from({ length }, (_, i) => ({ id: String(i), label: String(i + 1), taken: Boolean(mask & (1 << i)) })),
  });
  const seen = new Set([0]);
  let best: number | null = null;
  for (const mask of seen) {
    const row = rowOf(mask);
    const sellable = row.seats.filter((s) => !s.taken && newLonelySeats(row, new Set([s.id])).length === 0);
    if (sellable.length === 0 && best === null) best = mask;
    for (const s of sellable) seen.add(mask | (1 << Number(s.id)));
  }
  return { sold: rowOf(best!).seats.filter((s) => s.taken).map((s) => Number(s.label)), states: seen.size };
}
