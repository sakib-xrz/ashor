import { afterEach, expect, test } from "vitest";
import { db } from "../src/lib/db.ts";
import { createSeedBookings } from "../src/scripts/seed-data.ts";
import { searchBookings } from "../src/modules/organizer/organizer.service.ts";
import { http, newUser, newVenue, setClock, type Venue } from "./helpers.ts";

const range = "from=2026-12-29&to=2027-01-10";
afterEach(() => setClock(null));
const report = async (venue: Venue, name: string, query = range) =>
  (await http.get(`/organizer/events/${venue.eventId}/reports/${name}?${query}`).auth(venue.organizer.token, { type: "bearer" })).body;

test("revenue groups by the day in Dhaka and includes days without sales", async () => {
  const venue = await newVenue();
  await createSeedBookings(venue.eventId, (await newUser()).id);
  const { days, totals } = await report(venue, "revenue");
  expect(days).toHaveLength(13);
  expect(days.filter((d: { bookings: number }) => d.bookings).map((d: { day: string; bookings: number }) => [d.day, d.bookings])).toEqual([
    ["2026-12-30", 1], ["2026-12-31", 2], ["2027-01-01", 1], ["2027-01-10", 2],
  ]);
  const { _sum } = await db.booking.aggregate({ where: { eventId: venue.eventId }, _sum: { payable: true } });
  expect(totals).toEqual({ bookings: 6, revenue: _sum.payable, refunds: 0 });
});

test("sections show sold seats and occupancy", async () => {
  const venue = await newVenue();
  await createSeedBookings(venue.eventId, (await newUser()).id);
  expect((await report(venue, "sections")).sections).toEqual([
    { section: "VIP", capacity: 20, sold: 8, occupancy: 40 },
    { section: "GOLD", capacity: 48, sold: 7, occupancy: 14.58 },
    { section: "SILVER", capacity: 90, sold: 7, occupancy: 7.78 },
  ]);
});

test("the booking list searches, filters and pages without gaps or repeats", async () => {
  const venue = await newVenue();
  const user = await newUser();
  const ids = Object.values(await createSeedBookings(venue.eventId, user.id));
  const seen: string[] = [];
  let cursor = "";
  do {
    const page = await report(venue, "bookings", `${range}&limit=4${cursor && `&cursor=${cursor}`}`);
    seen.push(...page.bookings.map((b: { id: string }) => b.id));
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toEqual(ids.reverse());
  expect((await report(venue, "bookings", `${range}&email=${user.email.slice(3, 20)}`)).bookings).toHaveLength(6);
  expect((await report(venue, "bookings", `${range}&email=%25`)).bookings).toHaveLength(0);
  expect((await report(venue, "bookings", `${range}&status=CANCELLED`)).bookings).toHaveLength(0);
  // The last second of a Dhaka day belongs to that day.
  expect((await report(venue, "bookings", "from=2026-12-31&to=2026-12-31")).bookings).toHaveLength(2);
});

test("TC-22: the number of SQL queries is the same for 10 and 100 rows", async () => {
  const venue = await newVenue();
  const user = await newUser();
  await db.booking.createMany({
    data: Array.from({ length: 120 }, (_, i) => {
      const at = new Date(Date.UTC(2027, 0, 1, 0, i));
      return {
        eventId: venue.eventId, userId: user.id, customerEmail: user.email, status: "PAID" as const, idempotencyKey: `n-${i}`, requestHash: "x",
        heldAt: at, holdExpiresAt: at, paidAt: at, paidOn: at, gross: 0, earlyBird: 0, subtotal: 0, discount: 0, serviceFee: 0, vat: 0, payable: 0,
      };
    }),
  });
  const queriesFor = async (limit: number) => {
    let queries = 0;
    const original = db.$queryRaw;
    db.$queryRaw = ((...args: Parameters<typeof original>) => (queries++, original.apply(db, args))) as typeof original;
    const { bookings } = await searchBookings({ id: venue.eventId, timezone: "Asia/Dhaka" }, { from: "2027-01-01", to: "2027-01-02", limit });
    db.$queryRaw = original;
    expect(bookings).toHaveLength(limit);
    return queries;
  };
  expect(await queriesFor(10)).toBe(2);
  expect(await queriesFor(100)).toBe(2);
});
