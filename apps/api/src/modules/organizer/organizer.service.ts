import { db, Prisma } from "../../lib/db.ts";
import { AppError, notFound } from "../../lib/errors.ts";

/** Another organizer's event looks like one that does not exist. */
export async function requireOwnEvent(eventId: string, organizerId: string) {
  const event = await db.event.findFirst({
    where: { id: eventId, organizerId },
    select: { id: true, name: true, startsAt: true, timezone: true },
  });
  if (!event) throw notFound("Event");
  return event;
}

export async function listOwnEvents(organizerId: string) {
  return db.event.findMany({
    where: { organizerId },
    orderBy: { startsAt: "desc" },
    select: { id: true, name: true, venueName: true, startsAt: true, timezone: true },
  });
}

export interface DateRange {
  from: string;
  to: string;
}

/** Revenue and bookings per business day. Days without sales are included as zero. */
export async function revenueByDay(eventId: string, { from, to }: DateRange) {
  const days = await db.$queryRaw<{ day: string; bookings: number; revenue: number; refunds: number }[]>`
    WITH sales AS (
      SELECT paid_on, count(*) AS bookings, sum(payable) AS revenue
      FROM bookings
      WHERE event_id = ${eventId}::uuid AND paid_on BETWEEN ${from}::date AND ${to}::date
      GROUP BY paid_on
    ), returned AS (
      SELECT refund_on, sum(amount) AS refunds
      FROM refunds
      WHERE event_id = ${eventId}::uuid AND reason = 'CUSTOMER_CANCELLED'
        AND refund_on BETWEEN ${from}::date AND ${to}::date
      GROUP BY refund_on
    )
    SELECT to_char(d, 'YYYY-MM-DD') AS day,
           coalesce(s.bookings, 0)::int AS bookings,
           coalesce(s.revenue, 0)::float8 AS revenue,
           coalesce(r.refunds, 0)::float8 AS refunds
    FROM generate_series(${from}::date::timestamp, ${to}::date::timestamp, interval '1 day') AS d
    LEFT JOIN sales s ON s.paid_on = d::date
    LEFT JOIN returned r ON r.refund_on = d::date
    ORDER BY d`;
  const total = (key: "bookings" | "revenue" | "refunds") => days.reduce((sum, day) => sum + day[key], 0);
  return { days, totals: { bookings: total("bookings"), revenue: total("revenue"), refunds: total("refunds") } };
}

/** Seats sold in the range and still sold today, per section. */
export async function salesBySection(eventId: string, { from, to }: DateRange) {
  const sections = await db.$queryRaw<{ section: string; capacity: number; sold: number }[]>`
    SELECT c.name AS section, c.capacity, coalesce(s.sold, 0)::int AS sold
    FROM sections c
    LEFT JOIN (
      SELECT section_id, count(*) AS sold
      FROM booking_seats
      WHERE event_id = ${eventId}::uuid AND active AND sold_on BETWEEN ${from}::date AND ${to}::date
      GROUP BY section_id
    ) s ON s.section_id = c.id
    WHERE c.event_id = ${eventId}::uuid
    ORDER BY c.sort_order`;
  return sections.map((s) => ({ ...s, occupancy: s.capacity === 0 ? 0 : Math.round((s.sold / s.capacity) * 10_000) / 100 }));
}

export interface BookingFilter extends DateRange {
  email?: string | undefined;
  status?: "PAID" | "CANCELLED" | undefined;
  cursor?: string | undefined;
  limit: number;
}

const encodeCursor = (row: { paidAt: Date; id: string }) =>
  Buffer.from(`${row.paidAt.toISOString()}|${row.id}`).toString("base64url");

function decodeCursor(cursor: string): { paidAt: string; id: string } {
  const [paidAt = "", id = ""] = Buffer.from(cursor, "base64url").toString().split("|");
  if (Number.isNaN(Date.parse(paidAt)) || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new AppError(400, "INVALID_INPUT", "The page cursor is not valid.");
  }
  return { paidAt, id };
}

/**
 * Keyset pagination: each page starts right after the last row of the previous one, so page 5,000
 * costs the same as page 1. Two queries, however many rows are on the page.
 */
export async function searchBookings(event: { id: string; timezone: string }, filter: BookingFilter) {
  const where = [
    Prisma.sql`event_id = ${event.id}::uuid`,
    // Whole business days, written as instants so the index on paid_at serves both filter and order.
    Prisma.sql`paid_at >= ${filter.from}::date::timestamp AT TIME ZONE ${event.timezone}::text`,
    Prisma.sql`paid_at < (${filter.to}::date + 1)::timestamp AT TIME ZONE ${event.timezone}::text`,
  ];
  if (filter.status) where.push(Prisma.sql`status = ${filter.status}::"BookingStatus"`);
  if (filter.email) {
    const pattern = `%${filter.email.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
    where.push(Prisma.sql`customer_email LIKE ${pattern}`);
  }
  if (filter.cursor) {
    const { paidAt, id } = decodeCursor(filter.cursor);
    where.push(Prisma.sql`(paid_at, id) < (${paidAt}::timestamptz, ${id}::uuid)`);
  }
  const found = await db.$queryRaw<{ id: string; email: string; status: string; paidAt: Date; payable: number }[]>`
    SELECT id, customer_email AS email, status::text, paid_at AS "paidAt", payable
    FROM bookings
    WHERE ${Prisma.join(where, " AND ")}
    ORDER BY paid_at DESC, id DESC
    LIMIT ${filter.limit + 1}`;
  const page = found.slice(0, filter.limit);
  const seats = await db.$queryRaw<{ bookingId: string; label: string; cancelled: boolean }[]>`
    SELECT bs.booking_id AS "bookingId", s.label, bs.cancelled_at IS NOT NULL AS cancelled
    FROM booking_seats bs JOIN seats s ON s.id = bs.seat_id JOIN seat_rows r ON r.id = s.row_id
    WHERE bs.booking_id = ANY(${page.map((b) => b.id)}::uuid[])
    ORDER BY r.sort_order, s.number`;
  const seatsOf = Map.groupBy(seats, (s) => s.bookingId);
  return {
    bookings: page.map((b) => ({
      ...b,
      seats: (seatsOf.get(b.id) ?? []).map(({ label, cancelled }) => ({ label, cancelled })),
    })),
    nextCursor: found.length > filter.limit ? encodeCursor(page.at(-1)!) : null,
  };
}

/** Payments an organizer has to look at: wrong amounts and money to give back. */
export async function paymentProblems(eventId: string) {
  const payments = await db.payment.findMany({
    where: { status: { in: ["AMOUNT_MISMATCH", "REFUND_DUE"] }, booking: { eventId } },
    orderBy: { settledAt: "desc" },
    take: 100,
    include: { booking: { select: { customerEmail: true } } },
  });
  return payments.map((p) => ({
    ref: p.ref,
    bookingId: p.bookingId,
    email: p.booking.customerEmail,
    status: p.status,
    amountBdt: p.amountBdt,
    problem: p.problem,
    at: p.settledAt,
  }));
}
