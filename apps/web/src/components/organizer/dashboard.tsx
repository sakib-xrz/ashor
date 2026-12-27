"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { LoadError, Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { ReportDateRange } from "./report-date-range";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequiredUser } from "@/hooks/use-session";
import { api, serverNow, type DateRange } from "@/lib/api";
import { longDate, money, paper, shortDateTime } from "@/lib/format";
import type { OrganizerEvent } from "@/lib/types";
import { BookingTable } from "./booking-table";
import { RevenueChart } from "./revenue-chart";

const dayKey = (time: number, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);

/** The 30 days up to the event are when most seats sell. */
function defaultRange(event: OrganizerEvent): DateRange {
  const start = Date.parse(event.startsAt);
  return { from: dayKey(start - 30 * 86_400_000, event.timezone), to: dayKey(start, event.timezone) };
}

/** The event that starts soonest, or the most recent one when all are over. Events come newest first. */
const nextEvent = (events: OrganizerEvent[]) => events.findLast((e) => Date.parse(e.startsAt) > serverNow()) ?? events[0];

export function Dashboard() {
  const user = useRequiredUser("ORGANIZER");
  const { data: events, error, refetch } = useQuery({ queryKey: ["organizer-events"], queryFn: api.organizerEvents, enabled: Boolean(user) });
  const [eventId, setEventId] = useState<string | null>(null);
  if (error && !events) return <div className="page"><LoadError error={error} retry={() => void refetch()} what="event list" /></div>;
  if (!events) return <div className="page pt-6" role="status" aria-label="Loading your events"><Skeleton className="h-96 w-full" /></div>;
  const event = events.find((e) => e.id === eventId) ?? nextEvent(events);
  if (!event) return <div className="page"><Notice title="You have no events yet">Load a venue file to put your first event on sale.</Notice></div>;
  return <EventSales key={event.id} event={event} events={events} onChangeEvent={setEventId} />;
}

function EventSales({ event, events, onChangeEvent }: { event: OrganizerEvent; events: OrganizerEvent[]; onChangeEvent: (id: string) => void }) {
  const [range, setRange] = useState(() => defaultRange(event));
  const options = { placeholderData: keepPreviousData };
  const revenue = useQuery({ queryKey: ["revenue", event.id, range], queryFn: () => api.revenue(event.id, range), ...options });
  const sections = useQuery({ queryKey: ["sections", event.id, range], queryFn: () => api.sectionSales(event.id, range), ...options });
  const problems = useQuery({ queryKey: ["problems", event.id], queryFn: () => api.problems(event.id), refetchInterval: 30_000 });
  const failed = [revenue, sections].find((q) => q.error && !q.data);

  return (
    <div className="page pt-4 pb-20 sm:pt-8">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1>{event.name}</h1>
          <p className="mt-2 text-lg text-muted-foreground">{event.venueName}, {longDate(event.startsAt, event.timezone)}</p>
        </div>
        <Button asChild variant="outline"><Link href={`/events/${event.id}`}>Watch the seat map</Link></Button>
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-4 border-y-2 border-foreground py-4">
        {events.length > 1 && (
          <div className="grid gap-1.5">
            <Label htmlFor="event" className="text-base">Event</Label>
            <Select value={event.id} onValueChange={onChangeEvent}>
              <SelectTrigger id="event" className="h-11! w-64 max-w-full border-2 bg-card text-base"><SelectValue /></SelectTrigger>
              <SelectContent>{events.map((e) => <SelectItem key={e.id} value={e.id} className="text-base">{e.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <ReportDateRange range={range} onChange={setRange} />
      </div>

      {problems.data && problems.data.length > 0 && (
        <section aria-labelledby="problems-title" className="mt-8 border-2 border-primary bg-card p-5">
          <h2 id="problems-title">Payments that need you</h2>
          <ul className="mt-3 divide-y-2 divide-foreground/15">
            {problems.data.map((p) => (
              <li key={p.ref} className="grid gap-x-6 py-3 sm:grid-cols-[1fr_auto]">
                <p className="font-semibold">{p.status === "REFUND_DUE" ? `Refund ${money(p.amountBdt * 100)} to ${p.email}` : `Check a payment from ${p.email}`}</p>
                <p className="text-muted-foreground sm:text-right">{shortDateTime(p.at, event.timezone)}</p>
                <p className="sm:col-span-2">{p.problem}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {failed ? (
        <LoadError error={failed.error!} retry={() => { void revenue.refetch(); void sections.refetch(); }} what="report" />
      ) : (
        <div className="mt-8 grid gap-x-12 gap-y-10 lg:grid-cols-[1fr_21rem]">
          <section aria-labelledby="revenue-title" className="min-w-0">
            <h2 id="revenue-title">Revenue by day</h2>
            {revenue.data ? <RevenueChart report={revenue.data} /> : <Skeleton className="mt-4 h-72 w-full" />}
          </section>
          <section aria-labelledby="sections-title">
            <h2 id="sections-title">Seats sold</h2>
            {sections.data ? (
              <ul className="mt-4 grid gap-5">
                {sections.data.map((s, i) => (
                  <li key={s.section} style={paper(i)}>
                    <p className="flex items-baseline justify-between gap-3">
                      <span className="text-lg font-bold">{s.section}</span>
                      <span>{s.sold.toLocaleString("en-IN")} of {s.capacity.toLocaleString("en-IN")}, {s.occupancy.toFixed(2)}%</span>
                    </p>
                    <div aria-hidden className="mt-1.5 h-6 border-[1.5px] border-foreground bg-card">
                      <div className="h-full border-r-[1.5px] border-foreground bg-(--paper)" style={{ width: `${Math.min(s.occupancy, 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : <Skeleton className="mt-4 h-48 w-full" />}
          </section>
        </div>
      )}
      <BookingTable key={`${range.from}-${range.to}`} event={event} range={range} />
    </div>
  );
}
