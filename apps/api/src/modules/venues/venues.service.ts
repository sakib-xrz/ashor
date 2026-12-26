import { randomUUID } from "node:crypto";
import { db } from "../../lib/db.ts";
import type { VenueFile } from "./venues.validation.ts";

/** Creates an event with all its seats, prices, limits and promotions. Returns the existing one if the slug is known. */
export async function createVenue(venue: VenueFile, organizerId: string): Promise<{ id: string; created: boolean }> {
  const existing = await db.event.findUnique({ where: { slug: venue.slug }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };

  const { sections, promotions, ...settings } = venue;
  const event = { id: randomUUID(), organizerId, ...settings };
  let rowOrder = 0;
  const layout = sections.map((section, sortOrder) => ({
    id: randomUUID(),
    eventId: event.id,
    name: section.name,
    price: section.price,
    capacity: section.rows.length * section.seatsPerRow,
    sortOrder,
    seatsPerRow: section.seatsPerRow,
    rows: section.rows.map((label) => ({ id: randomUUID(), label, sortOrder: rowOrder++ })),
  }));
  const rows = layout.flatMap((s) => s.rows.map((r) => ({ ...r, eventId: event.id, sectionId: s.id })));
  const seats = layout.flatMap((s) =>
    s.rows.flatMap((r) =>
      Array.from({ length: s.seatsPerRow }, (_, i) => ({
        eventId: event.id,
        sectionId: s.id,
        rowId: r.id,
        number: i + 1,
        label: `${r.label}-${i + 1}`,
      })),
    ),
  );
  await db.$transaction(async (tx) => {
    await tx.event.create({ data: event });
    await tx.section.createMany({ data: layout.map(({ rows: _rows, seatsPerRow: _count, ...section }) => section) });
    await tx.seatRow.createMany({ data: rows });
    await tx.seat.createMany({ data: seats });
    await tx.promotion.createMany({ data: promotions.map((p) => ({ ...p, eventId: event.id })) });
  });
  return { id: event.id, created: true };
}
