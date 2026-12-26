import type { Request, RequestHandler } from "express";
import * as bookings from "./bookings.service.ts";
import { createHold, releaseHold } from "./holds.service.ts";
import * as payments from "../payments/payments.service.ts";
import { cancelBody, couponBody, holdBody, idempotencyKeyHeader, parseBookingId } from "./bookings.validation.ts";

const own = async (req: Request): Promise<string> => {
  const id = parseBookingId(req.params.id);
  await bookings.requireOwnBooking(id, req.user!.id);
  return id;
};

export const create: RequestHandler = async (req, res) => {
  const input = holdBody.parse(req.body);
  const idempotencyKey = idempotencyKeyHeader.parse(req.get("Idempotency-Key"));
  const { bookingId } = await createHold({ ...input, user: req.user!, idempotencyKey });
  res.status(201).json(await bookings.getBooking(bookingId));
};

export const list: RequestHandler = async (req, res) => {
  res.json({ bookings: await bookings.listBookings(req.user!.id) });
};

export const get: RequestHandler = async (req, res) => {
  res.json(await bookings.getBooking(await own(req)));
};

export const setCoupon: RequestHandler = async (req, res) => {
  const id = await own(req);
  const { couponCode } = couponBody.parse(req.body);
  await bookings.setCoupon(id, couponCode);
  res.json(await bookings.getBooking(id));
};

export const release: RequestHandler = async (req, res) => {
  const id = await own(req);
  await releaseHold(id);
  res.json(await bookings.getBooking(id));
};

export const cancel: RequestHandler = async (req, res) => {
  const id = await own(req);
  const { seatIds } = cancelBody.parse(req.body);
  await bookings.cancelSeats(id, seatIds);
  res.json(await bookings.getBooking(id));
};

export const startPayment: RequestHandler = async (req, res) => {
  const { ref, amountBdt } = await payments.startPayment(await own(req));
  res.status(201).json({ ref, amountBdt });
};
