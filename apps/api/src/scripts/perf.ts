/** Times every report on the bulk event and prints the plan of the slowest query: npm run perf */
import { db } from "../lib/db.ts";
import { redis } from "../lib/redis.ts";
import { revenueByDay, salesBySection, searchBookings } from "../modules/organizer/organizer.service.ts";

const event = await db.event.findFirstOrThrow({ where: { slug: { startsWith: "bulk-" } }, orderBy: { slug: "asc" } });
const range = { from: "2026-08-01", to: "2026-12-31" };
const page = { ...range, limit: 20 };

const middle = await db.booking.findFirstOrThrow({ where: { eventId: event.id }, orderBy: [{ paidAt: "desc" }, { id: "desc" }], skip: 100_000 });
const deepCursor = Buffer.from(`${middle.paidAt!.toISOString()}|${middle.id}`).toString("base64url");
const reports: [string, () => Promise<unknown>][] = [
  ["revenue per day", () => revenueByDay(event.id, range)],
  ["seats per section", () => salesBySection(event.id, range)],
  ["bookings, page 1", () => searchBookings(event, page)],
  ["bookings, page 5,000 (keyset)", () => searchBookings(event, { ...page, cursor: deepCursor })],
  ["bookings, rare email", () => searchBookings(event, { ...page, email: "buyer19999@" })],
  ["bookings, common email part", () => searchBookings(event, { ...page, email: "example" })],
  ["bookings, email with no match", () => searchBookings(event, { ...page, email: "nobody@nowhere" })],
  ["bookings, two letters, no match", () => searchBookings(event, { ...page, email: "zq" })],
  ["bookings, cancelled only", () => searchBookings(event, { ...page, status: "CANCELLED" })],
];
for (const [name, run] of reports) {
  const times: number[] = [];
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  const [first] = times;
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(34)} first ${first!.toFixed(0).padStart(4)} ms   median ${times[5]!.toFixed(0).padStart(4)} ms   slowest ${times[10]!.toFixed(0).padStart(4)} ms`);
}
await db.$disconnect();
redis.disconnect();
