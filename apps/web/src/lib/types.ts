/** Shapes of the API. All money is integer poisha unless the name says BDT. */

export interface User {
  id: string;
  email: string;
  name: string;
  role: "CUSTOMER" | "ORGANIZER";
}

export interface EventSummary {
  id: string;
  name: string;
  venueName: string;
  startsAt: string;
  timezone: string;
  sections: { name: string; price: number }[];
}

export type SeatStatus = "FREE" | "HELD" | "SOLD";

export interface MapSeat {
  id: string;
  label: string;
  number: number;
  status: SeatStatus;
  until?: string;
}

export interface MapRow {
  label: string;
  seats: MapSeat[];
}

export interface MapSection {
  name: string;
  price: number;
  rows: MapRow[];
}

export interface SeatMap {
  id: string;
  name: string;
  venueName: string;
  startsAt: string;
  timezone: string;
  maxSeatsPerBooking: number;
  holdSeconds: number;
  version: number;
  offers: { name: string; percent: number; sections: string[]; minSeats: number; endsAt: string | null }[];
  sections: MapSection[];
}

export type BookingStatus = "HELD" | "PAID" | "EXPIRED" | "RELEASED" | "REFUND_DUE" | "CANCELLED";

export interface BookingSeat {
  id: string;
  label: string;
  section: string;
  price: number;
  netPrice: number;
  cancelledAt: string | null;
  refundAmount: number | null;
  refundIfCancelledNow: number | null;
  ticketCode: string | null;
}

export interface Booking {
  id: string;
  status: BookingStatus;
  event: { id: string; name: string; venueName: string; startsAt: string; timezone: string };
  holdExpiresAt: string;
  paidAt: string | null;
  price: {
    gross: number;
    earlyBird: number;
    subtotal: number;
    discount: number;
    discountName: string | null;
    serviceFee: number;
    vat: number;
    payable: number;
  };
  couponCode: string | null;
  coupon: "NONE" | "APPLIED" | "UNKNOWN" | "EXPIRED" | "BELOW_MINIMUM" | "OTHER_DISCOUNT_IS_BETTER";
  seats: BookingSeat[];
  refundPercent: number;
  payment: { ref: string; status: "PENDING" | "FAILED" | "SUCCEEDED" | "AMOUNT_MISMATCH" | "REFUND_DUE"; amountBdt: number } | null;
  refunds: { id: string; reason: string; amount: number; createdAt: string }[];
}

export interface BookingListItem {
  id: string;
  status: BookingStatus;
  eventName: string;
  startsAt: string;
  timezone: string;
  seats: string[];
  payable: number;
  holdExpiresAt: string;
}

export interface OrganizerEvent {
  id: string;
  name: string;
  venueName: string;
  startsAt: string;
  timezone: string;
}

export interface RevenueReport {
  days: { day: string; bookings: number; revenue: number; refunds: number }[];
  totals: { bookings: number; revenue: number; refunds: number };
}

export interface SectionSales {
  section: string;
  capacity: number;
  sold: number;
  occupancy: number;
}

export interface BookingPage {
  bookings: { id: string; email: string; status: string; paidAt: string; payable: number; seats: { label: string; cancelled: boolean }[] }[];
  nextCursor: string | null;
}

export interface PaymentProblem {
  ref: string;
  bookingId: string;
  email: string;
  status: "AMOUNT_MISMATCH" | "REFUND_DUE";
  amountBdt: number;
  problem: string | null;
  at: string;
}
