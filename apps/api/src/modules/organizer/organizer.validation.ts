import { z } from "zod";

const day = z.iso.date("Use a date like 2027-01-15.");
export const dateRange = z
  .object({ from: day, to: day })
  .refine((r) => r.from <= r.to, "The start date must not be after the end date.")
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 366 * 86_400_000, "Choose a range of at most one year.");

export const bookingFilters = z.object({
  email: z.string().trim().max(200).transform((v) => v || undefined).optional(),
  status: z.enum(["PAID", "CANCELLED"]).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
