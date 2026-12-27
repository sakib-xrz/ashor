import type { BookingStatus } from "./types";

export const STATUS_TEXT: Record<BookingStatus, string> = {
  HELD: "Waiting for payment",
  PAID: "Paid",
  EXPIRED: "Hold ended",
  RELEASED: "Given up",
  REFUND_DUE: "Refund on the way",
  CANCELLED: "Cancelled",
};
