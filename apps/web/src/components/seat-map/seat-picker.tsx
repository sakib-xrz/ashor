"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { LoadError } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useServerNow } from "@/hooks/use-now";
import { useSeatMap } from "@/hooks/use-seat-map";
import { useRequiredUser } from "@/hooks/use-session";
import { api, ApiError } from "@/lib/api";
import { findBestSeats } from "@/lib/best-seats";
import { longDate, money, paper, plural } from "@/lib/format";
import type { MapSeat, SeatMap } from "@/lib/types";
import { SeatGrid, SeatLegend } from "./seat-grid";

/** A hold that has run out is free, even if the message about it never came. */
function withExpiredHoldsFreed(map: SeatMap, now: number): SeatMap {
  const isOver = (seat: MapSeat) => seat.status === "HELD" && seat.until !== undefined && Date.parse(seat.until) <= now;
  if (!map.sections.some((s) => s.rows.some((r) => r.seats.some(isOver)))) return map;
  return {
    ...map,
    sections: map.sections.map((s) => ({
      ...s,
      rows: s.rows.map((r) => ({ ...r, seats: r.seats.map((seat) => (isOver(seat) ? { ...seat, status: "FREE" as const } : seat)) })),
    })),
  };
}

export function SeatPicker({ eventId }: { eventId: string }) {
  const user = useRequiredUser();
  const { data, error, refetch, isLive } = useSeatMap(eventId, Boolean(user));
  if (error && !data) {
    return <div className="page"><LoadError error={error} retry={() => void refetch()} what="seat map" /></div>;
  }
  if (!data || !user) {
    return (
      <div className="page grid gap-6 pt-6" role="status" aria-label="Loading the seat map">
        <Skeleton className="h-14 w-2/3" />
        <Skeleton className="h-[30rem] w-full" />
      </div>
    );
  }
  return <Picker map={data} isLive={isLive} canBuy={user.role === "CUSTOMER"} />;
}

function Picker({ map: latest, isLive, canBuy }: { map: SeatMap; isLive: boolean; canBuy: boolean }) {
  const router = useRouter();
  const client = useQueryClient();
  const now = useServerNow();
  const map = useMemo(() => withExpiredHoldsFreed(latest, now), [latest, now]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [size, setSize] = useState(Math.min(2, map.maxSeatsPerBooking));
  const [sectionName, setSectionName] = useState<string | null>(null);
  const [revealSeat, setRevealSeat] = useState<string | null>(null);
  const attempt = useRef<{ key: string; seats: string } | null>(null);

  const seats = useMemo(
    () => map.sections.flatMap((section, index) => section.rows.flatMap((row) => row.seats.map((seat) => ({ ...seat, section, index })))),
    [map],
  );

  const hold = useMutation({
    mutationFn: (seatIds: string[]) => {
      // The same selection keeps its key, so a retry after a lost answer returns the same hold.
      const signature = [...seatIds].sort().join();
      if (attempt.current?.seats !== signature) attempt.current = { key: crypto.randomUUID(), seats: signature };
      return api.hold({ eventId: map.id, seatIds }, attempt.current.key);
    },
    onSuccess: (booking) => {
      client.setQueryData(["booking", booking.id], booking);
      router.push(`/checkout/${booking.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status > 0 && error.status < 500) attempt.current = null;
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ["seat-map", map.id] });
    },
  });
  const isOurs = hold.isPending || hold.isSuccess;

  // Someone else took a chosen seat: say which one and keep the rest.
  const lost = isOurs ? [] : seats.filter((s) => chosen.has(s.id) && s.status !== "FREE");
  const [lostNotice, setLostNotice] = useState<{ labels: string; kept: number } | null>(null);
  if (lost.length > 0) {
    setChosen(new Set([...chosen].filter((id) => !lost.some((s) => s.id === id))));
    setLostNotice({ labels: lost.map((s) => s.label).join(", "), kept: chosen.size - lost.length });
  }
  useEffect(() => {
    if (!lostNotice) return;
    const { labels, kept } = lostNotice;
    toast.warning(`${labels} ${labels.includes(",") ? "were" : "was"} just taken by someone else.`, {
      description: kept > 0 ? `Your other ${plural(kept, "seat")} ${kept === 1 ? "is" : "are"} still selected.` : "Choose another seat.",
      duration: 8_000,
    });
  }, [lostNotice]);

  const mine = seats.filter((s) => chosen.has(s.id));
  const violations = hold.error instanceof ApiError ? hold.error.violations : [];
  const alone = new Set(violations.filter((v) => v.ruleId === "LONELY_SEAT").flatMap((v) => v.seats));

  function change(next: ReadonlySet<string>) {
    if (hold.isPending) return;
    hold.reset();
    setChosen(next);
  }
  function toggle(seat: MapSeat) {
    const next = new Set(chosen);
    if (!next.delete(seat.id)) {
      if (next.size >= map.maxSeatsPerBooking) {
        toast(`You can book at most ${map.maxSeatsPerBooking} seats at once.`, { id: "max-seats" });
        return;
      }
      next.add(seat.id);
    }
    change(next);
  }
  function pickBest() {
    const sections = sectionName ? map.sections.filter((s) => s.name === sectionName) : map.sections;
    const best = findBestSeats(sections, size);
    if (!best) {
      toast(`No ${plural(size, "free seat")} together${sectionName ? ` in ${sectionName}` : ""}. Try fewer seats or another section.`);
      return;
    }
    change(new Set(best));
    setRevealSeat(best[Math.floor(best.length / 2)]!);
  }

  const total = mine.reduce((sum, s) => sum + s.section.price, 0);

  return (
    <div className="page pt-2 pb-48 sm:pt-4 lg:pb-16">
      <h1>{map.name}</h1>
      <p className="mt-2 text-lg text-muted-foreground">
        {map.venueName}, {longDate(map.startsAt, map.timezone)}
      </p>

      <div className="mt-6 grid gap-x-12 gap-y-6 lg:grid-cols-[1fr_21rem]">
        <section aria-label="Find seats" className="flex min-w-0 flex-col">
          {canBuy && (
            <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3 border-y-2 border-foreground py-3 sm:mb-6 sm:py-4">
              <fieldset>
                <legend className="mb-1.5 font-semibold">Seats together</legend>
                <div className="flex">
                  {Array.from({ length: map.maxSeatsPerBooking }, (_, i) => i + 1).map((n) => (
                    <label key={n} className="-ml-0.5 grid size-11 cursor-pointer place-items-center border-2 border-foreground font-bold first:ml-0 has-checked:bg-foreground has-checked:text-background has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
                      <input type="radio" name="size" className="sr-only" checked={size === n} onChange={() => setSize(n)} />
                      {n}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="min-w-0 max-sm:-mx-4 max-sm:w-[calc(100%+2rem)]">
                <legend className="mb-1.5 font-semibold max-sm:px-4">Section</legend>
                <div className="flex gap-1.5 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1 sm:flex-wrap">
                  {[null, ...map.sections].map((section, i) => {
                    const free = section?.rows.reduce((sum, r) => sum + r.seats.filter((s) => s.status === "FREE").length, 0);
                    return (
                      <label
                        key={section?.name ?? "any"}
                        style={section ? paper(i - 1) : undefined}
                        className="flex h-11 flex-none cursor-pointer items-center gap-1.5 border-2 border-foreground/40 bg-(--paper) px-3 font-semibold has-checked:border-foreground has-checked:shadow-[inset_0_-4px_0_var(--foreground)] has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
                      >
                        <input type="radio" name="section" className="sr-only" checked={sectionName === (section?.name ?? null)} onChange={() => setSectionName(section?.name ?? null)} />
                        {section?.name ?? "Any"}
                        {section && <span className="font-normal">{free} free</span>}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <Button variant="outline" onClick={pickBest}>Pick the best {size === 1 ? "seat" : size}</Button>
            </div>
          )}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 max-sm:contents">
            <div className="max-sm:order-last"><SeatLegend /></div>
            <p role="status" className="flex items-center gap-2 font-semibold max-sm:mb-3">
              <span aria-hidden className={isLive ? "size-2.5 rounded-full bg-[#157347]" : "size-2.5 border-2 border-primary"} />
              {isLive ? "Live" : "Reconnecting. Seats may be out of date."}
            </p>
          </div>
          <SeatGrid sections={map.sections} selected={chosen} alone={alone} onToggle={canBuy ? toggle : () => {}} revealSeat={revealSeat} />
        </section>

        {canBuy && (
          <aside aria-label="Your selection" className="fixed inset-x-0 bottom-0 z-10 lg:sticky lg:inset-auto lg:top-6 lg:self-start">
            <div className="ticket max-lg:[&>*]:[mask:none]! max-lg:border-t-2 max-lg:border-foreground">
              <div className="max-lg:py-3!">
                <h2 className="max-lg:sr-only">Your ticket</h2>
                {mine.length === 0 ? (
                  <p className="text-muted-foreground lg:mt-3 lg:min-h-24">Choose up to {map.maxSeatsPerBooking} seats on the map.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5 lg:mt-4 lg:min-h-24 lg:content-start">
                    {mine.map((seat) => (
                      <li key={seat.id}>
                        <button
                          type="button"
                          style={paper(seat.index)}
                          onClick={() => toggle(seat)}
                          aria-label={`Remove ${seat.label}`}
                          className="flex h-9 items-center gap-1.5 border-[1.5px] border-foreground bg-(--paper) px-2 font-bold"
                        >
                          {seat.label} <span aria-hidden>×</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {hold.error && (
                  <div role="alert" className="mt-3 border-l-4 border-primary pl-3 font-semibold">
                    {violations.length > 0 ? violations.map((v) => <p key={v.ruleId + v.seats.join()}>{v.message}</p>) : <p>{hold.error.message}</p>}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-4 max-lg:py-3! lg:flex-col lg:items-stretch">
                <p className="flex items-baseline gap-2 lg:justify-between">
                  <span className="max-lg:sr-only">Before offers and fees</span>
                  <span className="text-3xl leading-none font-extrabold [font-stretch:75%]">{money(total)}</span>
                </p>
                <Button size="lg" disabled={mine.length === 0 || isOurs} onClick={() => hold.mutate(mine.map((s) => s.id))}>
                  {isOurs ? "Holding…" : mine.length === 0 ? "Hold seats" : `Hold ${plural(mine.length, "seat")}`}
                </Button>
              </div>
            </div>
            <div className="mt-5 hidden gap-1 text-muted-foreground lg:grid">
              <p>We hold your seats for {Math.round(map.holdSeconds / 60)} minutes while you pay.</p>
              {map.offers.map((offer) => (
                <p key={offer.name}>
                  {offer.name}: {offer.percent}% off{offer.sections.length > 0 && ` ${offer.sections.join(" and ")}`}
                  {offer.minSeats > 0 && ` for ${offer.minSeats} or more seats`}
                  {offer.endsAt && ` until ${longDate(new Date(Date.parse(offer.endsAt) - 60_000).toISOString(), map.timezone)}`}.
                </p>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
