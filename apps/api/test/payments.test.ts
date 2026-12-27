import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, test } from "vitest";
import { db } from "../src/lib/db.ts";
import { signWebhook } from "../src/modules/payments/payments.service.ts";
import { issueTickets, relayOutbox } from "../src/modules/tickets/tickets.service.ts";
import { booking, buy, hold, http, newUser, newVenue, setClock, startPayment, webhook } from "./helpers.ts";

const NOON = "2026-12-29T12:00:00+06:00";
const AFTER_EXPIRY = "2026-12-29T12:09:00+06:00";
afterEach(() => setClock(null));

async function heldWithPayment(seats = ["C-1", "C-2"]) {
  const venue = await newVenue();
  const user = await newUser();
  const held = await hold(venue, user, seats);
  return { venue, user, id: held.body.id as string, payment: await startPayment(user, held.body.id) };
}

describe("webhooks", () => {
  test("the signature matches the first example of Appendix C", () => {
    const body = '{"event_id":"evt_1001","type":"payment.succeeded","payment_ref":"PAY-1001","amount":7220}';
    expect(signWebhook("1798700000", body, "whsec_fullstack_test")).toBe("80b3d49b457bfe360e0575fcdb493bc3e406db312494266eddb9018c71d6d7d4");
  });

  test("TC-16: the same event three times in parallel pays once, with one ticket per seat", async () => {
    const { user, id, payment } = await heldWithPayment();
    const eventId = `evt_${randomUUID()}`;
    const responses = await Promise.all([1, 2, 3].map(() => webhook(payment, { eventId })));
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(responses.map((r) => r.body.outcome).sort()).toEqual(["DUPLICATE", "DUPLICATE", "PAID"]);
    expect(await db.outboxJob.count({ where: { bookingId: id } })).toBe(1);
    await Promise.all([issueTickets(id), issueTickets(id), issueTickets(id)]);
    expect(await db.ticket.count({ where: { bookingSeat: { bookingId: id } } })).toBe(2);
    expect((await booking(user, id)).seats.every((s: { ticketCode: string | null }) => s.ticketCode)).toBe(true);
    // Every delivery is kept.
    expect(await db.webhookDelivery.count({ where: { eventId } })).toBe(3);
  });

  test("payment after a voluntary release records one full refund and leaves the new owner alone", async () => {
    const { venue, user, id, payment } = await heldWithPayment();
    await http.post(`/bookings/${id}/release`).auth(user.token, { type: "bearer" }).expect(200);
    const owner = await buy(venue, ["C-1", "C-2"]);
    const replies = await Promise.all([webhook(payment), webhook(payment)]);
    expect(replies.map((r) => r.body.outcome).sort()).toEqual(["DUPLICATE", "HOLD_RELEASED"]);
    const released = await booking(user, id);
    expect(released.status).toBe("REFUND_DUE");
    expect(released.payment.status).toBe("REFUND_DUE");
    expect(released.refunds).toMatchObject([{ reason: "HOLD_RELEASED", amount: payment.amountBdt * 100 }]);
    expect(await db.outboxJob.count({ where: { bookingId: id } })).toBe(0);
    expect((await booking(owner.user, owner.bookingId)).status).toBe("PAID");
  });

  test("TC-17: a failure that arrives after the success changes nothing", async () => {
    const { user, id, payment } = await heldWithPayment();
    await webhook(payment);
    expect((await webhook(payment, { type: "payment.failed" })).body.outcome).toBe("IGNORED");
    expect((await booking(user, id)).status).toBe("PAID");
  });

  test("a success that arrives after the failure still pays: the money moved", async () => {
    const { user, id, payment } = await heldWithPayment();
    await webhook(payment, { type: "payment.failed" });
    expect((await booking(user, id)).status).toBe("HELD");
    await webhook(payment);
    expect((await booking(user, id)).status).toBe("PAID");
  });

  test("TC-18: paid too late and the seats belong to someone else", async () => {
    const venue = await newVenue();
    const late = await newUser();
    setClock(NOON);
    const held = await hold(venue, late, ["C-1", "C-2"]);
    const payment = await startPayment(late, held.body.id);
    setClock(AFTER_EXPIRY);
    const owner = await buy(venue, ["C-1", "C-2"]);
    const responses = await Promise.all([webhook(payment), webhook(payment)]);
    expect(responses.map((r) => r.body.outcome).sort()).toEqual(["DUPLICATE", "SEATS_SOLD_TO_OTHERS"]);
    expect((await booking(owner.user, owner.bookingId)).status).toBe("PAID");
    const lost = await booking(late, held.body.id);
    expect(lost.status).toBe("REFUND_DUE");
    expect(lost.refunds).toMatchObject([{ reason: "SEATS_SOLD_TO_OTHERS", amount: held.body.price.payable }]);
    const problems = await http.get(`/organizer/events/${venue.eventId}/problems`).auth(venue.organizer.token, { type: "bearer" });
    expect(problems.body.payments).toMatchObject([{ ref: payment.ref, status: "REFUND_DUE" }]);
  });

  test("D3: paid too late but all seats are still free, so the customer keeps them", async () => {
    const venue = await newVenue();
    const user = await newUser();
    setClock(NOON);
    const held = await hold(venue, user, ["C-1", "C-2"]);
    const payment = await startPayment(user, held.body.id);
    setClock(AFTER_EXPIRY);
    expect((await webhook(payment)).body.outcome).toBe("PAID_LATE");
    expect((await booking(user, held.body.id)).status).toBe("PAID");
    expect((await hold(venue, await newUser(), ["C-1", "C-2"])).status).toBe(409);
  });

  test("D3: one lost seat is enough to refund everything, and the others stay on sale", async () => {
    const venue = await newVenue();
    const user = await newUser();
    setClock(NOON);
    const held = await hold(venue, user, ["C-1", "C-2", "D-1", "D-2"]);
    const payment = await startPayment(user, held.body.id);
    setClock(AFTER_EXPIRY);
    await buy(venue, ["C-1", "C-2"]);
    expect((await webhook(payment)).body.outcome).toBe("SEATS_SOLD_TO_OTHERS");
    expect((await hold(venue, await newUser(), ["D-1", "D-2"])).status).toBe(201);
  });

  test("a late payment racing a new hold has exactly one winner", async () => {
    for (let round = 0; round < 10; round++) {
      const venue = await newVenue();
      const [late, other] = [await newUser(), await newUser()];
      setClock(NOON);
      const held = await hold(venue, late, ["C-1", "C-2"]);
      const payment = await startPayment(late, held.body.id);
      setClock(AFTER_EXPIRY);
      const [paid, taken] = await Promise.all([webhook(payment), hold(venue, other, ["C-1", "C-2"])]);
      const result = [paid.body.outcome, taken.status].join();
      expect(["PAID_LATE,409", "SEATS_SOLD_TO_OTHERS,201"]).toContain(result);
    }
  });

  test("TC-19: a changed character or an old timestamp is rejected and changes nothing", async () => {
    const { user, id, payment } = await heldWithPayment();
    const before = await db.webhookDelivery.count();
    const tampered = await webhook(payment, { tamper: (body) => body.replace("succeeded", "succeedee") });
    const old = await webhook(payment, { sentAt: new Date(Date.now() - 6 * 60_000) });
    const future = await webhook(payment, { sentAt: new Date(Date.now() + 6 * 60_000) });
    expect([tampered.status, old.status, future.status]).toEqual([401, 401, 401]);
    expect((await booking(user, id)).status).toBe("HELD");
    expect(await db.webhookDelivery.count()).toBe(before);
  });

  test("a wrong amount does not confirm the booking and the organizer sees why", async () => {
    const { venue, user, id, payment } = await heldWithPayment();
    expect((await webhook({ ...payment, amountBdt: payment.amountBdt - 1 })).body.outcome).toBe("AMOUNT_MISMATCH");
    expect((await booking(user, id)).status).toBe("HELD");
    const { body } = await http.get(`/organizer/events/${venue.eventId}/problems`).auth(venue.organizer.token, { type: "bearer" });
    expect(body.payments[0].problem).toContain(`${payment.amountBdt} BDT is payable`);
  });

  test("C3: a crash after commit loses nothing, because the job is in the same transaction", async () => {
    const { id, payment } = await heldWithPayment();
    await webhook(payment); // The process "dies" here: nothing was queued.
    const queued: string[] = [];
    await relayOutbox(async (job) => queued.push(job.bookingId));
    expect(queued).toContain(id);
    expect((await webhook(payment)).body.outcome).toBe("DUPLICATE"); // The gateway's retry.
  });

  test("the database refuses illegal transitions and changes to the webhook history", async () => {
    const { bookingId } = await buy(await newVenue(), ["C-1", "C-2"]);
    await expect(db.booking.update({ where: { id: bookingId }, data: { status: "HELD" } })).rejects.toThrow(/illegal booking transition/);
    await expect(db.webhookDelivery.deleteMany({})).rejects.toThrow(/append-only/);
  });
});
