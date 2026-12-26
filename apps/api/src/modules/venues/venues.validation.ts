import { z } from "zod";

const bps = z.number().int().min(0).max(10_000);
const poisha = z.number().int().min(0);
const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const venueFile = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  venueName: z.string().min(1),
  startsAt: instant,
  timezone: z.string().min(1),
  maxSeatsPerBooking: z.number().int().positive(),
  holdSeconds: z.number().int().positive(),
  serviceFeeBps: bps,
  serviceFeeMin: poisha,
  serviceFeeMax: poisha,
  vatBps: bps,
  refundTiers: z.array(z.object({ minHoursBefore: z.number().min(0), percentBps: bps })),
  sections: z
    .array(
      z.object({
        name: z.string().min(1),
        price: poisha.positive(),
        rows: z.array(z.string().min(1)).min(1),
        seatsPerRow: z.number().int().positive(),
      }),
    )
    .min(1),
  promotions: z.array(
    z.object({
      code: z.string().min(1),
      name: z.string().min(1),
      kind: z.enum(["SEAT_PERCENT", "BOOKING_PERCENT"]),
      percentBps: bps,
      sectionNames: z.array(z.string()).default([]),
      couponCode: z.string().toUpperCase().nullable().default(null),
      minSeats: z.number().int().min(0).default(0),
      minSubtotal: poisha.default(0),
      maxDiscount: poisha.nullable().default(null),
      endsAt: instant.nullable().default(null),
      priority: z.number().int(),
    }),
  ),
});
export type VenueFile = z.infer<typeof venueFile>;
