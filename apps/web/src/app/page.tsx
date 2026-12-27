"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { LoadError, Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { dateParts, money, paper } from "@/lib/format";
import type { EventSummary } from "@/lib/types";

function EventTicket({ event, index }: { event: EventSummary; index: number }) {
  const { weekday, day, month, time } = dateParts(event.startsAt, event.timezone);
  return (
    <li>
      <article className="ticket ticket-wide" style={paper(index + 1)}>
        <div className="flex flex-col justify-between gap-8 sm:p-8!">
          <div>
            <h2 className="text-[clamp(2.25rem,1.4rem+4vw,4.5rem)] leading-[0.92] font-extrabold [font-stretch:75%]">{event.name}</h2>
            <p className="mt-3 text-lg">
              {event.venueName}, {weekday} at {time}
            </p>
          </div>
          <ul className="flex flex-wrap gap-2" aria-label="Sections and prices">
            {event.sections.map((section, i) => (
              <li key={section.name} style={paper(i)} className="border-[1.5px] border-foreground bg-(--paper) px-2.5 py-1 font-semibold">
                {section.name} {money(section.price)}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-end justify-between gap-4 md:flex-col md:items-stretch">
          <p className="font-extrabold [font-stretch:75%]">
            <span className="block text-7xl leading-[0.8] md:text-9xl">{day}</span>
            <span className="mt-2 block text-2xl leading-none">{month}</span>
          </p>
          <Button asChild size="lg">
            <Link href={`/events/${event.id}`} aria-label={`Choose seats for ${event.name}`}>
              Choose seats
            </Link>
          </Button>
        </div>
      </article>
    </li>
  );
}

export default function HomePage() {
  const { data, error, refetch } = useQuery({ queryKey: ["events"], queryFn: api.events });
  return (
    <div className="page pt-6 pb-20 sm:pt-12">
      <h1 className="max-w-[14ch]">Pick the exact seat you want</h1>
      <p className="mt-4 mb-10 max-w-[46ch] text-lg text-muted-foreground">
        See every seat live, hold yours while you pay, and get a ticket for each one.
      </p>
      {error && !data && <LoadError error={error} retry={() => void refetch()} what="event list" />}
      {!data && !error && <Skeleton className="h-72 w-full" aria-label="Loading events" />}
      {data?.length === 0 && <Notice title="No events on sale">New events appear here as soon as their seats open.</Notice>}
      <ul className="grid gap-8">
        {data?.map((event, i) => (
          <EventTicket key={event.id} event={event} index={i} />
        ))}
      </ul>
    </div>
  );
}
