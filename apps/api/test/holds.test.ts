import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, test } from "vitest";
import { db } from "../src/lib/db.ts";
import { sweepExpiredHolds } from "../src/modules/bookings/holds.service.ts";
import { booking, buy, hold, http, newUser, newVenue, sellDirectly, setClock } from "./helpers.ts";

const NOON = "2026-12-29T12:00:00+06:00";
afterEach(() => setClock(null));

const lonely = (body: { error: { violations: { ruleId: string; seats: string[] }[] } }) =>
  body.error.violations.find((v) => v.ruleId === "LONELY_SEAT")?.seats;

/** At most one active owner per seat, checked on the data itself. */
async function expectNoDoubleSale(eventId: string) {
  const doubled = await db.$queryRaw<unknown[]>`
    SELECT seat_id FROM booking_seats WHERE event_id = ${eventId}::uuid AND active GROUP BY seat_id HAVING count(*) > 1`;
  expect(doubled).toEqual([]);
}

describe("selection rules", () => {
  test("TC-01: 7 seats are blocked", async () => {
    const venue = await newVenue();
    const response = await hold(venue, await newUser(), ["A-1", "A-2", "A-3", "A-4", "A-5", "A-6", "A-7"]);
    expect(response.status).toBe(422);
    expect(response.body.error.violations).toMatchObject([{ ruleId: "MAX_SEATS" }]);
    expect(response.body.error.violations[0].message).toContain("at most 6");
  });

  test("TC-02: C-6, C-7 would leave C-5 alone; C-5, C-6 is fine", async () => {
    const venue = await newVenue();
    await buy(venue, ["C-1", "C-2", "C-3", "C-4"]);
    const user = await newUser();
    const blocked = await hold(venue, user, ["C-6", "C-7"]);
    expect(blocked.status).toBe(422);
    expect(lonely(blocked.body)).toEqual(["C-5"]);
    expect((await hold(venue, user, ["C-5", "C-6"])).status).toBe(201);
  });

  test("TC-03: D-2, D-3, D-5 leaves D-1 and D-4 alone, both listed", async () => {
    const venue = await newVenue();
    const response = await hold(venue, await newUser(), ["D-2", "D-3", "D-5"]);
    expect(response.status).toBe(422);
    expect(lonely(response.body)).toEqual(["D-1", "D-4"]);
  });

  test("TC-04: a seat that was already alone can be booked", async () => {
    const venue = await newVenue();
    await sellDirectly(venue, ["F-1", "F-3"]);
    expect((await hold(venue, await newUser(), ["F-2"])).status).toBe(201);
  });

  test("all violations are returned at once", async () => {
    const venue = await newVenue();
    await buy(venue, ["C-1", "C-2"]);
    const response = await hold(venue, await newUser(), ["C-2", "C-4", "D-2", "D-3", "D-4", "D-5", "D-6"]);
    expect(response.status).toBe(409);
    expect(response.body.error.violations.map((v: { ruleId: string }) => v.ruleId).sort()).toEqual(["LONELY_SEAT", "MAX_SEATS", "SEAT_TAKEN"]);
    expect(lonely(response.body)).toEqual(["C-3", "D-1"]);
  });

  test("D2: one of the last two seats can be bought when the section offers no better choice", async () => {
    const venue = await newVenue();
    const vip = [...Array(10)].flatMap((_, i) => [`A-${i + 1}`, `B-${i + 1}`]);
    await sellDirectly(venue, vip.filter((l) => l !== "A-4" && l !== "A-5"));
    expect((await hold(venue, await newUser(), ["A-4"])).status).toBe(201);
  });

  test("D2: the rule still applies while the section has a better choice", async () => {
    const venue = await newVenue();
    const rowA = [...Array(10)].map((_, i) => `A-${i + 1}`);
    await sellDirectly(venue, rowA.filter((l) => l !== "A-4" && l !== "A-5"));
    expect((await hold(venue, await newUser(), ["A-4"])).status).toBe(422);
  });

  test("a seat of another event is refused", async () => {
    const [venue, other] = [await newVenue(), await newVenue()];
    const mixed = { ...venue, seat: { "A-1": venue.seat["A-1"]!, "A-2": other.seat["A-2"]! } };
    const response = await hold(mixed, await newUser(), ["A-1", "A-2"]);
    expect(response.status).toBe(422);
    expect(response.body.error.violations[0].ruleId).toBe("UNKNOWN_SEAT");
  });

  test("a different venue works with its own limits, without code changes", async () => {
    const venue = await newVenue("chattogram-jazz-night");
    const tooMany = await hold(venue, await newUser(), ["X-1", "X-2", "X-3", "X-4", "X-5"]);
    expect(tooMany.body.error.violations.find((v: { ruleId: string }) => v.ruleId === "MAX_SEATS").message).toContain("at most 4");
    const held = await hold(venue, await newUser(), ["CC-1", "CC-2"]);
    expect(held.body.price).toMatchObject({ gross: 360_000, discount: 18_000, discountName: "Pair offer" });
  });
});

describe("parallel requests on a real PostgreSQL", () => {
  test("TC-05: 50 customers, the same two seats, exactly one hold", async () => {
    const venue = await newVenue();
    const users = await Promise.all(Array.from({ length: 50 }, () => newUser()));
    const responses = await Promise.all(users.map((user) => hold(venue, user, ["C-1", "C-2"])));
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = responses.filter((r) => r.status === 409);
    expect(refused).toHaveLength(49);
    for (const { body } of refused) expect(body.error.violations[0]).toMatchObject({ ruleId: "SEAT_TAKEN", seats: ["C-1", "C-2"] });
    await expectNoDoubleSale(venue.eventId);
  });

  test("TC-06: E-1, E-2 against E-4, E-5 never leaves E-3 alone (20 times)", async () => {
    for (let round = 0; round < 20; round++) {
      const venue = await newVenue();
      const [a, b] = await Promise.all([newUser(), newUser()]);
      const responses = await Promise.all([hold(venue, a, ["E-1", "E-2"]), hold(venue, b, ["E-4", "E-5"])]);
      expect(responses.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(lonely(responses.find((r) => r.status === 422)!.body)).toEqual(["E-3"]);
    }
  });

  test("TC-07: the same seats in opposite order cause no deadlock and no 500 (20 times)", async () => {
    for (let round = 0; round < 20; round++) {
      const venue = await newVenue();
      const [a, b] = await Promise.all([newUser(), newUser()]);
      const responses = await Promise.all([hold(venue, a, ["C-1", "C-2", "C-3"]), hold(venue, b, ["C-3", "C-2", "C-1"])]);
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    }
  });

  test("several rows locked in opposite order cause no deadlock", async () => {
    for (let round = 0; round < 10; round++) {
      const venue = await newVenue();
      const users = await Promise.all(Array.from({ length: 6 }, () => newUser()));
      const responses = await Promise.all(
        users.map((user, i) => hold(venue, user, i % 2 ? ["C-1", "D-1", "E-1"] : ["E-1", "D-1", "C-1"])),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    }
  });

  test("the database refuses a second active owner even without our code", async () => {
    const venue = await newVenue();
    await sellDirectly(venue, ["A-1"]);
    await expect(sellDirectly(venue, ["A-1"])).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("expiry and repeats", () => {
  test("TC-14: at 8:00 the seats are free at once, with the worker stopped", async () => {
    const venue = await newVenue();
    const [first, second] = [await newUser(), await newUser()];
    setClock(NOON);
    const held = await hold(venue, first, ["C-1", "C-2"]);
    setClock("2026-12-29T12:07:59.999+06:00");
    expect((await hold(venue, second, ["C-1", "C-2"])).status).toBe(409);
    setClock("2026-12-29T12:08:00+06:00");
    expect((await booking(first, held.body.id)).status).toBe("EXPIRED");
    expect((await hold(venue, second, ["C-1", "C-2"])).status).toBe(201);
    await expectNoDoubleSale(venue.eventId);
  });

  test("the sweep after a takeover does not free the new owner's seats", async () => {
    const venue = await newVenue();
    const [first, second] = [await newUser(), await newUser()];
    setClock(NOON);
    const old = await hold(venue, first, ["C-1", "C-2", "D-1", "D-2"]);
    setClock("2026-12-29T12:08:00+06:00");
    const taken = await hold(venue, second, ["C-1", "C-2"]);
    await sweepExpiredHolds();
    expect((await booking(first, old.body.id)).status).toBe("EXPIRED");
    expect(await db.bookingSeat.count({ where: { bookingId: taken.body.id, active: true } })).toBe(2);
    expect(await db.bookingSeat.count({ where: { bookingId: old.body.id, active: true } })).toBe(0);
  });

  test("TC-15: a double click returns the same hold", async () => {
    const venue = await newVenue();
    const user = await newUser();
    const key = randomUUID();
    const [a, b] = await Promise.all([hold(venue, user, ["C-1", "C-2"], { key }), hold(venue, user, ["C-1", "C-2"], { key })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body).toEqual(b.body);
    expect(await db.booking.count({ where: { userId: user.id } })).toBe(1);
  });

  test("a key reused for other seats is refused, also in parallel", async () => {
    const venue = await newVenue();
    const user = await newUser();
    const key = randomUUID();
    const responses = await Promise.all([hold(venue, user, ["C-1", "C-2"], { key }), hold(venue, user, ["K-1", "K-2"], { key })]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await db.booking.count({ where: { userId: user.id } })).toBe(1);
  });

  test("releasing a hold frees the seats and can be repeated", async () => {
    const venue = await newVenue();
    const user = await newUser();
    const held = await hold(venue, user, ["C-1", "C-2"]);
    for (let i = 0; i < 2; i++) {
      const released = await http.post(`/bookings/${held.body.id}/release`).auth(user.token, { type: "bearer" });
      expect(released.body.status).toBe("RELEASED");
    }
    expect((await hold(venue, await newUser(), ["C-1", "C-2"])).status).toBe(201);
  });

  test("one account cannot create holds without limit", async () => {
    const venue = await newVenue();
    const user = await newUser();
    const statuses: number[] = [];
    for (let i = 0; i < 45; i++) statuses.push((await hold(venue, user, ["A-1", "A-2", "A-3", "A-4", "A-5", "A-6", "A-7"])).status);
    expect(statuses).toContain(429);
  });
});
