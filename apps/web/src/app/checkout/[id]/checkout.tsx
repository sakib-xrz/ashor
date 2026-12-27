"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LoadError, Notice } from "@/components/notice";
import { PriceLines } from "@/components/ticket/price-lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useServerNow } from "@/hooks/use-now";
import { useRequiredUser } from "@/hooks/use-session";
import { api } from "@/lib/api";
import { longDate, plural } from "@/lib/format";
import type { Booking } from "@/lib/types";

const COUPON_TEXT: Record<Booking["coupon"], string | null> = {
  NONE: null,
  APPLIED: "Coupon applied.",
  UNKNOWN: "This coupon does not exist. Check the spelling.",
  EXPIRED: "This coupon had ended when you held your seats.",
  BELOW_MINIMUM: "Your seats cost less than this coupon needs.",
  OTHER_DISCOUNT_IS_BETTER: "Another offer saves you more, so we used that one.",
};

function Countdown({ secondsLeft }: { secondsLeft: number }) {
  const text = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
  return (
    <div className={secondsLeft <= 60 ? "text-primary" : undefined}>
      <p className="font-semibold">Seats held for</p>
      <p className="text-8xl leading-[0.85] font-extrabold [font-stretch:75%]" role="timer">{text}</p>
      <p role="status" className="mt-3 max-w-[36ch]">
        {secondsLeft <= 60 ? "Less than a minute left." : "If the time runs out, the seats go back on sale and you pay nothing."}
      </p>
    </div>
  );
}

export function Checkout({ bookingId }: { bookingId: string }) {
  const user = useRequiredUser("CUSTOMER");
  const router = useRouter();
  const client = useQueryClient();
  const now = useServerNow();
  const queryKey = ["booking", bookingId];
  const { data: booking, error, refetch } = useQuery({ queryKey, queryFn: () => api.booking(bookingId), enabled: Boolean(user) });

  const setCoupon = useMutation({
    mutationFn: (code: string | null) => api.setCoupon(bookingId, code),
    onSuccess: (updated) => client.setQueryData(queryKey, updated),
  });
  const pay = useMutation({
    mutationFn: () => api.startPayment(bookingId),
    onSuccess: ({ ref }) => router.push(`/pay/${ref}`),
  });
  const release = useMutation({
    mutationFn: () => api.release(bookingId),
    onSuccess: (updated) => {
      client.setQueryData(queryKey, updated);
      router.push(`/events/${updated.event.id}`);
    },
  });

  const status = booking?.status;
  const isSettled = status === "PAID" || status === "CANCELLED" || status === "REFUND_DUE";
  useEffect(() => {
    if (isSettled) router.replace(`/bookings/${bookingId}`);
  }, [isSettled, bookingId, router]);

  if (error && !booking) {
    return <div className="page"><LoadError error={error} retry={() => void refetch()} what="booking" /></div>;
  }
  if (!booking || isSettled) {
    return <div className="page pt-6" role="status" aria-label="Loading your booking"><Skeleton className="h-96 w-full" /></div>;
  }

  const secondsLeft = Math.max(0, Math.ceil((Date.parse(booking.holdExpiresAt) - now) / 1000));
  const labels = booking.seats.map((s) => s.label).join(", ");
  if (booking.status !== "HELD" || secondsLeft === 0) {
    const wasReleased = booking.status === "RELEASED";
    return (
      <div className="page">
        <Notice
          title={wasReleased ? "You gave up these seats" : "Your hold has ended"}
          action={
            <>
              <Button asChild size="lg"><Link href={`/events/${booking.event.id}`}>Choose seats again</Link></Button>
              {!wasReleased && booking.payment && <Button asChild variant="outline" size="lg"><Link href={`/bookings/${booking.id}`}>I already paid</Link></Button>}
            </>
          }
        >
          {labels} went back on sale, and you were not charged. {!wasReleased && "They may still be free."}
        </Notice>
      </div>
    );
  }

  const couponText = COUPON_TEXT[booking.coupon];
  const isLocked = booking.payment !== null && booking.payment.status !== "FAILED";
  return (
    <div className="page grid gap-10 pt-4 pb-20 lg:grid-cols-[1fr_26rem] lg:pt-8">
      <div>
        <h1>Pay for {plural(booking.seats.length, "seat")}</h1>
        <p className="mt-3 text-lg text-muted-foreground">
          {booking.event.name}, {longDate(booking.event.startsAt, booking.event.timezone)}
        </p>
        <div className="mt-8"><Countdown secondsLeft={secondsLeft} /></div>
        {booking.payment?.status === "FAILED" && (
          <p role="alert" className="mt-4 max-w-md border-l-4 border-primary pl-3 font-semibold">The last payment failed and you were not charged. You can try again while the seats are held.</p>
        )}
      </div>

      <div className="ticket self-start">
        <div className="pb-7!">
          <h2 className="text-4xl! font-extrabold">{labels}</h2>
          <p className="mt-1 mb-6">{[...new Set(booking.seats.map((s) => s.section))].join(", ")}</p>
          <PriceLines price={booking.price} />
        </div>
        <div className="grid gap-4 pt-6!">
          <form
            key={booking.couponCode ?? "none"}
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              setCoupon.mutate(String(new FormData(event.currentTarget).get("coupon")).trim() || null);
            }}
          >
            <Label htmlFor="coupon" className="text-base">Coupon</Label>
            <div className="flex gap-2">
              <Input id="coupon" name="coupon" defaultValue={booking.couponCode ?? ""} autoComplete="off" autoCapitalize="characters" disabled={isLocked} aria-describedby="coupon-result" />
              <Button type="submit" variant="outline" disabled={isLocked || setCoupon.isPending}>Apply</Button>
            </div>
            <p id="coupon-result" role="status" className="text-muted-foreground">
              {setCoupon.error?.message ?? (isLocked ? "The price is fixed because payment has started." : couponText)}
            </p>
          </form>
          <Button size="lg" onClick={() => pay.mutate()} disabled={pay.isPending || pay.isSuccess || setCoupon.isPending}>Go to payment</Button>
          <Button variant="ghost" onClick={() => release.mutate()} disabled={release.isPending}>Give up these seats</Button>
          {(pay.error ?? release.error) && <p role="alert" className="font-semibold text-destructive">{(pay.error ?? release.error)!.message}</p>}
        </div>
      </div>
    </div>
  );
}
