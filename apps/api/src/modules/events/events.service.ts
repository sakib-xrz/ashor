import { now } from "../../lib/clock.ts";
import { db } from "../../lib/db.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import type { SeatStatus } from "../../lib/live.ts";
import type { SessionUser } from "../auth/auth.service.ts";
import { isTaken, seatsWithOwners } from "../seats/seat-store.ts";

const MAX_MAP_SEATS = 20_000;

export async function listEvents() {
  return db.event.findMany({
    where: { startsAt: { gt: now() } },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      name: true,
      venueName: true,
      startsAt: true,
      timezone: true,
      sections: { orderBy: { sortOrder: "asc" }, select: { name: true, price: true } },
    },
  });
}

/** Customers may see every event; organizers only their own. REST and WebSocket both ask here. */
export async function requireVisibleEvent(user: SessionUser, eventId: string): Promise<void> {
  const event = await db.event.findFirst({
    where: { id: eventId, ...(user.role === "ORGANIZER" && { organizerId: user.id }) },
    select: { id: true },
  });
  if (!event) throw notFound("Event");
}

/** The whole seat map with the version it belongs to. */
export async function getSeatMap(eventId: string) {
  // One snapshot, so the version and the seats always match.
  return db.$transaction(
    async (tx) => {
      const event = await tx.event.findUnique({
        where: { id: eventId },
        include: { sections: { orderBy: { sortOrder: "asc" } }, promotions: { orderBy: { priority: "asc" } } },
      });
      if (!event) throw notFound("Event");
      // Bigger halls would need the map split by section; refusing is better than freezing the browser.
      if (event.sections.reduce((sum, s) => sum + s.capacity, 0) > MAX_MAP_SEATS) {
        throw new AppError(422, "MAP_TOO_LARGE", "This hall is too large to show as one seat map.");
      }
      const at = now();
      const seats = await seatsWithOwners(tx, { eventId });
      const sections = event.sections.map((section) => ({
        name: section.name,
        price: section.price,
        rows: [] as { label: string; seats: { id: string; label: string; number: number; status: SeatStatus; until?: string }[] }[],
      }));
      const sectionByName = new Map(sections.map((s) => [s.name, s]));
      for (const seat of seats) {
        const section = sectionByName.get(seat.section)!;
        let row = section.rows.at(-1);
        if (row?.label !== seat.rowLabel) {
          row = { label: seat.rowLabel, seats: [] };
          section.rows.push(row);
        }
        const status: SeatStatus = !isTaken(seat, at) ? "FREE" : seat.bookingStatus === "HELD" ? "HELD" : "SOLD";
        row.seats.push({
          id: seat.id,
          label: seat.label,
          number: seat.number,
          status,
          ...(status === "HELD" && { until: seat.holdExpiresAt!.toISOString() }),
        });
      }
      return {
        id: event.id,
        name: event.name,
        venueName: event.venueName,
        startsAt: event.startsAt,
        timezone: event.timezone,
        maxSeatsPerBooking: event.maxSeatsPerBooking,
        holdSeconds: event.holdSeconds,
        version: event.seatVersion,
        offers: event.promotions
          .filter((p) => !p.couponCode && (!p.endsAt || p.endsAt > at))
          .map((p) => ({ name: p.name, percent: p.percentBps / 100, sections: p.sectionNames, minSeats: p.minSeats, endsAt: p.endsAt })),
        sections,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
