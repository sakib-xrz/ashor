import { afterEach, describe, expect, test } from "vitest";
import { allocate, percentOf, refundPercentBps, roundToWholeBdt } from "../src/domain/pricing.ts";
import { businessDay } from "../src/domain/business-day.ts";
import { freeRuns, hasCompliantSelection } from "../src/domain/seat-rules.ts";
import { booking, buy, hold, http, newUser, newVenue, setClock } from "./helpers.ts";

const X = ["C-1", "C-2", "G-1", "G-2", "G-3"];
const Y = ["A-1", "A-2", "A-3", "A-4", "A-5", "A-6"];
const Z = ["H-1", "H-2", "H-3", "H-4"];
const LAST_SECOND_OF_2026 = "2026-12-31T23:59:59+06:00";
const NEW_YEAR = "2027-01-01T00:00:00+06:00";
afterEach(() => setClock(null));

async function priceOf(seats: string[], at: string, coupon = "STAGE15") {
  setClock(at);
  const response = await hold(await newVenue(), await newUser(), seats, { coupon });
  expect(response.status).toBe(201);
  return response.body;
}

describe("price", () => {
  test("TC-08: the capped coupon wins over the group discount", async () => {
    const { price, coupon } = await priceOf(X, LAST_SECOND_OF_2026);
    expect(price).toEqual({
      gross: 832_500, earlyBird: 99_900, subtotal: 732_600, discount: 60_000, discountName: "Coupon STAGE15",
      serviceFee: 15_000, vat: 34_380, payable: 722_000,
    });
    expect(coupon).toBe("APPLIED");
  });

  test("TC-09: one second later there is no early bird and the group discount wins", async () => {
    const { price, coupon } = await priceOf(X, NEW_YEAR);
    expect(price).toMatchObject({
      earlyBird: 0, subtotal: 832_500, discount: 66_600, discountName: "Group discount",
      serviceFee: 15_000, vat: 39_045, payable: 819_900,
    });
    expect(coupon).toBe("OTHER_DISCOUNT_IS_BETTER");
  });

  test("TC-10: six VIP seats", async () => {
    const { price } = await priceOf(Y, NEW_YEAR);
    expect(price).toMatchObject({ discount: 168_000, vat: 97_350, payable: 2_044_400 });
  });

  test("TC-11: the subtotal is too low for the coupon", async () => {
    const { price, coupon } = await priceOf(Z, LAST_SECOND_OF_2026);
    expect(price).toMatchObject({ subtotal: 448_800, discount: 35_904, serviceFee: 10_322, vat: 21_161, payable: 444_400 });
    expect(coupon).toBe("BELOW_MINIMUM");
  });

  test("TC-12: net prices add up to exactly subtotal - discount", async () => {
    const { seats } = await priceOf(X, LAST_SECOND_OF_2026);
    const net = seats.map((s: { label: string; netPrice: number }) => [s.label, s.netPrice]);
    expect(net).toEqual([["C-1", 181_783], ["C-2", 181_784], ["G-1", 103_011], ["G-2", 103_011], ["G-3", 103_011]]);
    expect(seats.reduce((sum: number, s: { netPrice: number }) => sum + s.netPrice, 0)).toBe(672_600);
  });

  test("a coupon can be added during checkout and is priced for the moment of the hold", async () => {
    const venue = await newVenue();
    const user = await newUser();
    setClock(LAST_SECOND_OF_2026);
    const held = await hold(venue, user, X);
    setClock("2027-01-01T00:03:00+06:00");
    const updated = await http.put(`/bookings/${held.body.id}/coupon`).auth(user.token, { type: "bearer" }).send({ couponCode: "stage15" });
    expect(updated.body.price.payable).toBe(722_000);
  });
});

describe("TC-13: refunds", () => {
  test.each([
    ["2027-01-12T19:00:00+06:00", [163_605, 92_710], 256_315],
    ["2027-01-12T19:00:01+06:00", [90_892, 51_506], 142_398],
    ["2027-01-14T19:00:00+06:00", [90_892, 51_506], 142_398],
    ["2027-01-14T19:00:01+06:00", [0, 0], 0],
  ])("cancel C-1 and G-3 at %s", async (at, perSeat, total) => {
    const venue = await newVenue();
    setClock(LAST_SECOND_OF_2026);
    const { user, bookingId } = await buy(venue, X, { coupon: "STAGE15" });
    setClock(at);
    const cancel = () =>
      http.post(`/bookings/${bookingId}/cancel`).auth(user.token, { type: "bearer" }).send({ seatIds: [venue.seat["C-1"], venue.seat["G-3"]] });
    // Two clicks at once: one refund.
    const responses = await Promise.all([cancel(), cancel()]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await booking(user, bookingId);
    expect(after.status).toBe("PAID");
    expect(after.seats.filter((s: { cancelledAt: string | null }) => s.cancelledAt).map((s: { refundAmount: number }) => s.refundAmount)).toEqual(perSeat);
    expect(after.refunds).toMatchObject([{ reason: "CUSTOMER_CANCELLED", amount: total }]);
  });

  test("cancelled seats go back on sale; cancelling all of them closes the booking", async () => {
    const venue = await newVenue();
    const { user, bookingId } = await buy(venue, ["C-1", "C-2"]);
    await http.post(`/bookings/${bookingId}/cancel`).auth(user.token, { type: "bearer" }).send({ seatIds: [venue.seat["C-1"], venue.seat["C-2"]] });
    expect((await booking(user, bookingId)).status).toBe("CANCELLED");
    expect((await hold(venue, await newUser(), ["C-1", "C-2"])).status).toBe(201);
  });
});

describe("pure helpers", () => {
  test("percentages round half-up in integers", () => {
    expect(percentOf(100, 50)).toBe(1); // 0.5 poisha
    expect(percentOf(99, 50)).toBe(0); // 0.495 poisha
    expect(percentOf(412_896, 250)).toBe(10_322); // TC-11: 10322.4
    expect(roundToWholeBdt(150)).toBe(200);
    expect(roundToWholeBdt(149)).toBe(100);
  });

  test("leftover poisha go to the largest remainders, ties to the earlier seat", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(10, [3, 3, 1])).toEqual([4, 4, 2]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
  });

  test("no refund after the event started", () => {
    const tiers = [{ minHoursBefore: 24, percentBps: 5000 }, { minHoursBefore: 72, percentBps: 9000 }];
    expect(refundPercentBps(tiers, new Date("2027-01-15T13:00:00Z"), new Date("2027-01-15T14:00:00Z"))).toBe(0);
  });

  test("business days follow the event's time zone", () => {
    expect(businessDay(new Date("2026-12-30T17:59:59Z"), "Asia/Dhaka")).toBe("2026-12-30");
    expect(businessDay(new Date("2026-12-30T18:00:00Z"), "Asia/Dhaka")).toBe("2026-12-31");
  });

  test("hasCompliantSelection agrees with trying every selection", () => {
    const isLonely = (taken: boolean[], i: number) => !taken[i] && (taken[i - 1] ?? true) && (taken[i + 1] ?? true);
    for (let mask = 0; mask < 2 ** 8; mask++) {
      const taken = Array.from({ length: 8 }, (_, i) => Boolean(mask & (1 << i)));
      for (let count = 1; count <= 4; count++) {
        let possible = false;
        for (let pick = 0; pick < 2 ** 8 && !possible; pick++) {
          const chosen = Array.from({ length: 8 }, (_, i) => Boolean(pick & (1 << i)));
          if (chosen.filter(Boolean).length !== count || chosen.some((c, i) => c && taken[i])) continue;
          const after = taken.map((t, i) => t || chosen[i]!);
          possible = !after.some((_, i) => isLonely(after, i) && !isLonely(taken, i));
        }
        expect(hasCompliantSelection(freeRuns(taken), count), `${mask}/${count}`).toBe(possible);
      }
    }
  });
});
