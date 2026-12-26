import { z } from "zod";
import { idParam } from "../../lib/params.ts";

export const parseBookingId = (value: unknown) => idParam(value, "Booking");

const seatIds = z.array(z.uuid()).min(1, "Choose at least one seat.").max(100);
const couponCode = z.string().trim().toUpperCase().max(40).nullish().transform((code) => code || null);

export const holdBody = z.object({ eventId: z.uuid(), seatIds, couponCode });
export const couponBody = z.object({ couponCode });
export const cancelBody = z.object({ seatIds });

export const idempotencyKeyHeader = z
  .string("Send an Idempotency-Key header.")
  .min(8, "The Idempotency-Key is too short.")
  .max(200);
