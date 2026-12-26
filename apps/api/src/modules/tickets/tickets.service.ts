import { randomBytes } from "node:crypto";
import { now } from "../../lib/clock.ts";
import { db } from "../../lib/db.ts";

/** Safe to run any number of times, also in parallel: one ticket per booking seat is a unique key. */
export async function issueTickets(bookingId: string): Promise<void> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: { seats: { where: { active: true, ticket: null } } },
  });
  if (booking?.status !== "PAID") return;
  await db.ticket.createMany({
    data: booking.seats.map((seat) => ({
      bookingSeatId: seat.id,
      code: randomBytes(8).toString("hex").toUpperCase(),
      issuedAt: now(),
    })),
    skipDuplicates: true,
  });
}

/**
 * Moves committed jobs to the queue. A crash between enqueue and the update queues a job twice,
 * which is harmless because issueTickets is repeatable. No job can be lost.
 */
export async function relayOutbox(enqueue: (job: { id: string; bookingId: string }) => Promise<unknown>): Promise<number> {
  const jobs = await db.outboxJob.findMany({ where: { processedAt: null }, orderBy: { id: "asc" }, take: 200 });
  for (const job of jobs) {
    await enqueue({ id: job.id.toString(), bookingId: job.bookingId });
    await db.outboxJob.update({ where: { id: job.id }, data: { processedAt: now() } });
  }
  return jobs.length;
}
