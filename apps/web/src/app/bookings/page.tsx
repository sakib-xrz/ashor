"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { LoadError, Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequiredUser } from "@/hooks/use-session";
import { api } from "@/lib/api";
import { longDate, money } from "@/lib/format";
import { STATUS_TEXT } from "@/lib/status";

export default function BookingsPage() {
  const user = useRequiredUser("CUSTOMER");
  const { data, error, refetch } = useQuery({ queryKey: ["bookings"], queryFn: api.bookings, enabled: Boolean(user) });
  return (
    <div className="page pt-4 pb-20 sm:pt-8">
      <h1>My bookings</h1>
      {error && !data && <LoadError error={error} retry={() => void refetch()} what="booking list" />}
      {!data && !error && <Skeleton className="mt-8 h-64 w-full" aria-label="Loading your bookings" />}
      {data?.length === 0 && (
        <Notice title="You have no bookings yet" action={<Button asChild><Link href="/">See events</Link></Button>}>
          Your tickets appear here after you pay.
        </Notice>
      )}
      <ul className="mt-8 border-t-2 border-foreground">
        {data?.map((booking) => (
          <li key={booking.id} className="border-b-2 border-foreground/25">
            <Link
              href={booking.status === "HELD" ? `/checkout/${booking.id}` : `/bookings/${booking.id}`}
              className="grid gap-x-6 gap-y-1 py-4 hover:bg-secondary sm:grid-cols-[1fr_auto] sm:px-3"
            >
              <span className="text-3xl leading-none font-extrabold [font-stretch:75%]">{booking.seats.join(", ")}</span>
              <span className="text-xl font-bold sm:text-right">{money(booking.payable)}</span>
              <span className="text-muted-foreground">{booking.eventName}, {longDate(booking.startsAt, booking.timezone)}</span>
              <span className="font-semibold sm:text-right">{STATUS_TEXT[booking.status]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
