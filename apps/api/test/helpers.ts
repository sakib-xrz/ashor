import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { now, setClock } from "../src/lib/clock.ts";
import { db } from "../src/lib/db.ts";
import type { SessionUser } from "../src/modules/auth/auth.service.ts";
import { signAccessToken } from "../src/modules/auth/auth.service.ts";
import { signWebhook } from "../src/modules/payments/payments.service.ts";
import { createVenue } from "../src/modules/venues/venues.service.ts";
import { venueFile } from "../src/modules/venues/venues.validation.ts";

export const app = createApp();
export const http = request(app);
export { setClock };

export interface TestUser extends SessionUser {
  token: string;
}

export async function newUser(role: "CUSTOMER" | "ORGANIZER" = "CUSTOMER"): Promise<TestUser> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@test.dev`, name: "Test", role, passwordHash: "x:y" },
  });
  return { id: user.id, email: user.email, name: user.name, role, token: await signAccessToken(user) };
}

export interface Venue {
  eventId: string;
  organizer: TestUser;
  /** Seat label to id. */
  seat: Record<string, string>;
}

/** Each test gets its own empty venue, so tests never disturb each other. */
export async function newVenue(file = "dhaka-winter-concert"): Promise<Venue> {
  const organizer = await newUser("ORGANIZER");
  const venue = venueFile.parse(JSON.parse(readFileSync(`venues/${file}.json`, "utf8")));
  const { id } = await createVenue({ ...venue, slug: randomUUID() }, organizer.id);
  const seats = await db.seat.findMany({ where: { eventId: id }, select: { id: true, label: true } });
  return { eventId: id, organizer, seat: Object.fromEntries(seats.map((s) => [s.label, s.id])) };
}

export function hold(
  venue: Venue,
  user: TestUser,
  labels: string[],
  options: { coupon?: string; key?: string } = {},
) {
  return http
    .post("/holds")
    .auth(user.token, { type: "bearer" })
    .set("Idempotency-Key", options.key ?? randomUUID())
    .send({ eventId: venue.eventId, seatIds: labels.map((l) => venue.seat[l]!), couponCode: options.coupon });
}

export async function startPayment(user: TestUser, bookingId: string): Promise<{ ref: string; amountBdt: number }> {
  const response = await http.post(`/bookings/${bookingId}/payments`).auth(user.token, { type: "bearer" });
  if (response.status !== 201) throw new Error(`payment not started: ${response.text}`);
  return response.body;
}

export function webhook(
  payment: { ref: string; amountBdt: number },
  options: { type?: string; eventId?: string; sentAt?: Date; tamper?: (body: string) => string } = {},
) {
  const body = JSON.stringify({
    event_id: options.eventId ?? `evt_${randomUUID()}`,
    type: options.type ?? "payment.succeeded",
    payment_ref: payment.ref,
    amount: payment.amountBdt,
  });
  const timestamp = Math.floor((options.sentAt ?? now()).getTime() / 1000).toString();
  return http
    .post("/webhooks/payment")
    .set("Content-Type", "application/json")
    .set("X-Timestamp", timestamp)
    .set("X-Signature", signWebhook(timestamp, body))
    .send(options.tamper ? options.tamper(body) : body);
}

/** Holds and pays, the way a customer would. */
export async function buy(venue: Venue, labels: string[], options: { user?: TestUser; coupon?: string } = {}) {
  const user = options.user ?? (await newUser());
  const held = await hold(venue, user, labels, options);
  if (held.status !== 201) throw new Error(`hold failed: ${held.text}`);
  const payment = await startPayment(user, held.body.id);
  const paid = await webhook(payment);
  if (paid.body.outcome !== "PAID") throw new Error(`payment failed: ${paid.text}`);
  return { user, bookingId: held.body.id as string, payment };
}

export const booking = async (user: TestUser, id: string) =>
  (await http.get(`/bookings/${id}`).auth(user.token, { type: "bearer" })).body;

/** Marks seats as sold without the selection rules, to build the starting state of a scenario. */
export async function sellDirectly(venue: Venue, labels: string[]): Promise<void> {
  const user = await newUser();
  const seats = await db.seat.findMany({ where: { id: { in: labels.map((l) => venue.seat[l]!) } } });
  const at = now();
  await db.booking.create({
    data: {
      eventId: venue.eventId, userId: user.id, customerEmail: user.email, status: "PAID",
      idempotencyKey: randomUUID(), requestHash: "test", heldAt: at, holdExpiresAt: at, paidAt: at, paidOn: at,
      gross: 0, earlyBird: 0, subtotal: 0, discount: 0, serviceFee: 0, vat: 0, payable: 0,
      seats: {
        create: seats.map((s) => ({ seatId: s.id, eventId: venue.eventId, sectionId: s.sectionId, price: 1, netPrice: 0, soldOn: at })),
      },
    },
  });
}
