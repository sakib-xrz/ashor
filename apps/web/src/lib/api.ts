import type { Booking, BookingListItem, BookingPage, EventSummary, OrganizerEvent, PaymentProblem, RevenueReport, SeatMap, SectionSales, User } from "./types";

export interface Violation {
  ruleId: "MAX_SEATS" | "LONELY_SEAT" | "SEAT_TAKEN" | "UNKNOWN_SEAT";
  seats: string[];
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly violations: Violation[] = [],
  ) {
    super(message);
  }
}

let clockOffset = 0;
/** The server's time, whatever the browser's own clock says. */
export const serverNow = () => Date.now() + clockOffset;

let refreshing: Promise<boolean> | null = null;
/** All requests that fail together share one refresh. */
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST" })
    .then((r) => r.ok, () => false)
    .finally(() => (refreshing = null));
  return refreshing;
}

async function call<T>(path: string, init: RequestInit = {}, canRefresh = true): Promise<T> {
  const sentAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "OFFLINE", "No connection. Check your internet and try again.");
  }
  const serverTime = response.headers.get("X-Server-Time");
  if (serverTime) clockOffset = Date.parse(serverTime) - (sentAt + Date.now()) / 2;

  if (response.status === 401 && canRefresh && (await refreshSession())) return call(path, init, false);
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "UNAVAILABLE",
      error?.message ?? "The server is not answering. Try again in a moment.",
      error?.violations,
    );
  }
  return body as T;
}

const send = <T>(method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}, canRefresh = true) =>
  call<T>(path, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, canRefresh);

export interface DateRange {
  from: string;
  to: string;
}

const query = (params: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1]))).toString();

export const api = {
  me: () => call<{ user: User }>("/auth/me").then((r) => r.user),
  signIn: (input: { email: string; password: string }) => send<{ user: User }>("POST", "/auth/login", input, {}, false).then((r) => r.user),
  register: (input: { email: string; password: string; name: string }) => send<{ user: User }>("POST", "/auth/register", input, {}, false).then((r) => r.user),
  signOut: () => send<void>("POST", "/auth/logout"),

  events: () => call<{ events: EventSummary[] }>("/events").then((r) => r.events),
  seatMap: (id: string) => call<SeatMap>(`/events/${id}/seats`),
  hold: (input: { eventId: string; seatIds: string[] }, key: string) => send<Booking>("POST", "/holds", input, { "Idempotency-Key": key }),

  bookings: () => call<{ bookings: BookingListItem[] }>("/bookings").then((r) => r.bookings),
  booking: (id: string) => call<Booking>(`/bookings/${id}`),
  setCoupon: (id: string, couponCode: string | null) => send<Booking>("PUT", `/bookings/${id}/coupon`, { couponCode }),
  release: (id: string) => send<Booking>("POST", `/bookings/${id}/release`),
  cancel: (id: string, seatIds: string[]) => send<Booking>("POST", `/bookings/${id}/cancel`, { seatIds }),
  startPayment: (id: string) => send<{ ref: string }>("POST", `/bookings/${id}/payments`),

  gatewayPayment: (ref: string) => call<{ ref: string; amountBdt: number; bookingId: string; status: string; lateSeconds: number }>(`/gateway/payments/${ref}`),
  gatewayPay: (ref: string, action: string) => send<{ accepted: true }>("POST", `/gateway/payments/${ref}`, { action }),

  organizerEvents: () => call<{ events: OrganizerEvent[] }>("/organizer/events").then((r) => r.events),
  revenue: (id: string, range: DateRange) => call<RevenueReport>(`/organizer/events/${id}/reports/revenue?${query({ ...range })}`),
  sectionSales: (id: string, range: DateRange) => call<{ sections: SectionSales[] }>(`/organizer/events/${id}/reports/sections?${query({ ...range })}`).then((r) => r.sections),
  bookingSearch: (id: string, filter: DateRange & { email?: string; status?: string; cursor?: string }) =>
    call<BookingPage>(`/organizer/events/${id}/reports/bookings?${query({ ...filter })}`),
  problems: (id: string) => call<{ payments: PaymentProblem[] }>(`/organizer/events/${id}/problems`).then((r) => r.payments),
};
