"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { LoadError, Notice } from "@/components/notice";
import { PriceLines } from "@/components/ticket/price-lines";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useServerNow } from "@/hooks/use-now";
import { useRequiredUser } from "@/hooks/use-session";
import { api } from "@/lib/api";
import { longDate, money, paper, plural } from "@/lib/format";
import type { Booking } from "@/lib/types";

/** Money can still be on its way after the hold ended, so an open payment keeps us looking. */
const isWaiting = (b: Booking) =>
  (b.status === "HELD" && b.payment?.status !== "FAILED") ||
  ((b.status === "EXPIRED" || b.status === "RELEASED") && b.payment?.status === "PENDING") ||
  (b.status === "PAID" && b.seats.some((s) => !s.cancelledAt && !s.ticketCode));

export function BookingDetails({ bookingId }: { bookingId: string }) {
  const user = useRequiredUser("CUSTOMER");
  const { data: booking, error, refetch } = useQuery({
    queryKey: ["booking", bookingId],
    queryFn: () => api.booking(bookingId),
    enabled: Boolean(user),
    refetchOnMount: "always",
    refetchInterval: ({ state }) => (state.data && isWaiting(state.data) ? 1_500 : false),
  });
  if (error && !booking) return <div className="page"><LoadError error={error} retry={() => void refetch()} what="booking" /></div>;
  if (!booking) return <div className="page pt-6" role="status" aria-label="Loading your booking"><Skeleton className="h-96 w-full" /></div>;

  return (
    <div className="page pt-4 pb-20 sm:pt-8">
      {booking.status === "PAID" || booking.status === "CANCELLED" ? <Tickets booking={booking} /> : <Unpaid booking={booking} />}
    </div>
  );
}

function Unpaid({ booking }: { booking: Booking }) {
  const now = useServerNow();
  const labels = booking.seats.map((s) => s.label).join(", ");
  const again = <Button asChild size="lg"><Link href={`/events/${booking.event.id}`}>Choose other seats</Link></Button>;

  if (booking.refunds.some((refund) => refund.reason === "HOLD_RELEASED")) {
    return (
      <Notice title="Full refund due" action={again}>
        Your payment arrived after you gave up {labels}. We owe you a full refund of{" "}
        <strong className="text-foreground">{money(booking.refunds.reduce((sum, r) => sum + r.amount, 0))}</strong>. The organizer has been notified in the dashboard.
      </Notice>
    );
  }
  if (booking.status === "REFUND_DUE") {
    return (
      <Notice title="Your payment came too late" action={again}>
        The hold on {labels} had ended and someone else bought {booking.seats.length === 1 ? "the seat" : "at least one of the seats"}. We owe you a full refund of{" "}
        <strong className="text-foreground">{money(booking.refunds.reduce((sum, r) => sum + r.amount, 0))}</strong>. The organizer has it on their list, so you do not need to do anything.
      </Notice>
    );
  }
  if (booking.payment?.status === "AMOUNT_MISMATCH") {
    return (
      <Notice title="The payment amount was wrong" action={again}>
        We received a different amount than the price of {labels}, so the booking is not confirmed. The organizer can see this payment and will sort it out.
      </Notice>
    );
  }
  if (booking.status === "HELD" && booking.payment?.status === "FAILED") {
    return (
      <Notice title="The payment failed" action={<Button asChild size="lg"><Link href={`/checkout/${booking.id}`}>Try again</Link></Button>}>
        You were not charged. {labels} {booking.seats.length === 1 ? "is" : "are"} still held for you.
      </Notice>
    );
  }
  if (booking.payment?.status === "PENDING" && booking.status === "RELEASED") {
    return (
      <Notice title="You gave up these seats" action={again}>
        {labels} went back on sale. Your payment is still pending. If it succeeds, you will be due a full refund.
      </Notice>
    );
  }
  if (booking.payment?.status === "PENDING") {
    const isOver = Date.parse(booking.holdExpiresAt) <= now;
    return (
      <Notice title="Waiting for the payment" action={<Button asChild variant="outline"><Link href={isOver ? `/events/${booking.event.id}` : `/checkout/${booking.id}`}>{isOver ? "Choose other seats" : "Back to checkout"}</Link></Button>}>
        {isOver
          ? `The hold on ${labels} has ended. If your payment still arrives, you get the seats if they are free, or a full refund.`
          : "The gateway tells us the result. This page updates by itself, so you can also close it and come back later."}
      </Notice>
    );
  }
  if (booking.status === "HELD") {
    return <Notice title="These seats are held for you" action={<Button asChild size="lg"><Link href={`/checkout/${booking.id}`}>Go to checkout</Link></Button>}>{labels}</Notice>;
  }
  return <Notice title={booking.status === "RELEASED" ? "You gave up these seats" : "This hold has ended"} action={again}>{labels} went back on sale, and you were not charged.</Notice>;
}

function Tickets({ booking }: { booking: Booking }) {
  const client = useQueryClient();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const active = booking.seats.filter((s) => !s.cancelledAt);
  const chosenSeats = active.filter((s) => chosen.has(s.id));
  const refund = chosenSeats.reduce((sum, s) => sum + (s.refundIfCancelledNow ?? 0), 0);
  const sections = [...new Set(booking.seats.map((s) => s.section))];
  const cancel = useMutation({
    mutationFn: () => api.cancel(booking.id, chosenSeats.map((s) => s.id)),
    onSuccess: (updated) => {
      client.setQueryData(["booking", booking.id], updated);
      void client.invalidateQueries({ queryKey: ["bookings"] });
      setChosen(new Set());
      toast.success(`Seats cancelled. Your refund is ${money(updated.refunds.at(-1)?.amount ?? 0)}.`);
    },
  });

  return (
    <>
      <h1>{booking.status === "CANCELLED" ? "Booking cancelled" : "Your seats are booked"}</h1>
      <p className="mt-3 text-lg text-muted-foreground">
        {booking.event.name}, {booking.event.venueName}, {longDate(booking.event.startsAt, booking.event.timezone)}
      </p>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_24rem]">
        <ul className="grid content-start gap-4">
          {booking.seats.map((seat) => (
            <li key={seat.id} className="ticket ticket-wide" style={seat.cancelledAt ? undefined : paper(sections.indexOf(seat.section))}>
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className={`text-6xl leading-[0.85] font-extrabold [font-stretch:75%] ${seat.cancelledAt ? "line-through decoration-4" : ""}`}>{seat.label}</p>
                  <p className="mt-2 font-semibold">{seat.section}</p>
                </div>
                <p className="text-right">
                  {seat.cancelledAt ? `Cancelled. Refund ${money(seat.refundAmount ?? 0)}` : money(seat.netPrice)}
                </p>
              </div>
              <div className="flex flex-col justify-center gap-2">
                {seat.cancelledAt ? (
                  <p>Not valid for entry</p>
                ) : (
                  <>
                    <p>
                      Ticket code
                      <span className="block text-xl leading-tight font-bold break-all" role="status">{seat.ticketCode?.replace(/(.{4})(?=.)/g, "$1 ") ?? "Printing your ticket…"}</span>
                    </p>
                    <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2">
                      <Checkbox
                        className="size-5 border-2 border-foreground bg-card"
                        checked={chosen.has(seat.id)}
                        onCheckedChange={(checked) => {
                          const next = new Set(chosen);
                          if (checked) next.add(seat.id);
                          else next.delete(seat.id);
                          setChosen(next);
                        }}
                      />
                      Cancel this seat
                    </label>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>

        <aside className="grid content-start gap-8">
          {active.length > 0 && (
            <section aria-labelledby="cancel-title">
              <h2 id="cancel-title">Cancel seats</h2>
              <p className="mt-2 text-muted-foreground">
                {booking.refundPercent > 0
                  ? `Tick the seats you no longer need. If you cancel now, you get ${booking.refundPercent}% of the seat price back. The service fee and VAT are not refunded.`
                  : "It is too close to the event for a refund. You can still cancel to free the seats."}
              </p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" className="mt-4" disabled={chosenSeats.length === 0 || cancel.isPending}>
                    {chosenSeats.length === 0 ? "Cancel seats" : `Cancel ${plural(chosenSeats.length, "seat")}, get ${money(refund)} back`}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Cancel {chosenSeats.map((s) => s.label).join(", ")}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      You get {money(refund)} back. {chosenSeats.length === 1 ? "The seat goes" : "The seats go"} on sale again right away, so this cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep my seats</AlertDialogCancel>
                    <AlertDialogAction onClick={() => cancel.mutate()}>Cancel {plural(chosenSeats.length, "seat")}</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {cancel.error && <p role="alert" className="mt-3 font-semibold text-destructive">{cancel.error.message}</p>}
            </section>
          )}
          <section aria-labelledby="paid-title" className="bg-card p-5">
            <h2 id="paid-title" className="mb-4">What you paid</h2>
            <PriceLines price={booking.price} />
          </section>
        </aside>
      </div>
    </>
  );
}
