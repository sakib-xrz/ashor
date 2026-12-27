"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { money, paper } from "@/lib/format";
import type { MapSeat, MapSection } from "@/lib/types";

interface Props {
  sections: MapSection[];
  selected: ReadonlySet<string>;
  /** Labels the server said would be left alone. */
  alone: ReadonlySet<string>;
  onToggle: (seat: MapSeat) => void;
  revealSeat: string | null;
}

const STATE_TEXT = { FREE: "free", HELD: "on hold by someone else", SOLD: "sold", SELECTED: "selected" } as const;

/** Rows curve gently towards the stage. */
const curve = (index: number, count: number) => {
  const fromCentre = (index - (count - 1) / 2) / 7;
  return -5 * fromCentre * fromCentre;
};

/**
 * One tab stop for the whole map; the arrow keys move between seats.
 * On small screens the rows scroll sideways together, starting at the centre of the hall.
 */
export function SeatGrid({ sections, selected, alone, onToggle, revealSeat }: Props) {
  const rows = sections.flatMap((section, sectionIndex) => section.rows.map((row) => ({ section, sectionIndex, row })));
  const [focus, setFocus] = useState({ row: 0, seat: 0 });
  const scroller = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
  }, []);

  // Bring a suggested seat into view on screens where the rows scroll.
  useEffect(() => {
    if (!revealSeat) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    buttons.current.get(revealSeat)?.scrollIntoView({ block: "center", inline: "center", behavior: calm ? "auto" : "smooth" });
  }, [revealSeat]);

  function move(event: React.KeyboardEvent, rowIndex: number, seatIndex: number) {
    const from = rows[rowIndex]!.row.seats;
    let target = { row: rowIndex, seat: seatIndex };
    const changeRow = (next: number) => {
      const row = rows[next]?.row.seats;
      if (!row) return;
      // Rows are centred, so go to the seat straight ahead rather than the one with the same number.
      const ahead = Math.round(seatIndex + (row.length - from.length) / 2);
      target = { row: next, seat: Math.min(Math.max(ahead, 0), row.length - 1) };
    };
    if (event.key === "ArrowRight") target.seat = Math.min(seatIndex + 1, from.length - 1);
    else if (event.key === "ArrowLeft") target.seat = Math.max(seatIndex - 1, 0);
    else if (event.key === "Home") target.seat = 0;
    else if (event.key === "End") target.seat = from.length - 1;
    else if (event.key === "ArrowUp") changeRow(rowIndex - 1);
    else if (event.key === "ArrowDown") changeRow(rowIndex + 1);
    else return;
    event.preventDefault();
    setFocus(target);
    buttons.current.get(rows[target.row]!.row.seats[target.seat]!.id)?.focus();
  }

  return (
    <div
      ref={scroller}
      className="-mx-4 overflow-x-auto overscroll-x-contain pt-1.5 pr-4 pb-4 sm:mx-0 sm:pr-0"
      role="group"
      aria-label="Seat map. Use the arrow keys to move and Space to select."
    >
      <div className="mx-auto flex w-max flex-col items-center gap-1.5 [--seat:2.375rem] sm:[--seat:2.25rem]">
        <svg viewBox="0 0 600 56" className="mb-3 w-full max-w-[36rem]" role="img" aria-label="The stage is at the top">
          <path d="M8 4h584l-26 34Q300 62 34 38Z" fill="var(--foreground)" />
          <text x="300" y="33" textAnchor="middle" fill="var(--background)" fontSize="22" fontWeight="700">Stage</text>
        </svg>
        {rows.map(({ section, sectionIndex, row }, rowIndex) => {
          const isFirst = section.rows[0] === row;
          return (
            <div key={row.label} className="contents">
              {isFirst && (
                <p className={`mb-1 flex items-baseline gap-2 text-lg leading-none font-bold ${rowIndex > 0 ? "mt-5" : ""}`}>
                  {section.name} <span className="font-medium">{money(section.price)}</span>
                </p>
              )}
              <div role="group" aria-label={`Row ${row.label}, ${section.name}`} className="flex items-center gap-1.5" style={paper(sectionIndex)}>
                <span aria-hidden className="sticky left-0 z-[1] grid h-(--seat) min-w-6 place-items-center bg-background px-1 font-bold shadow-[0_-6px_0_var(--background)]">{row.label}</span>
                {row.seats.map((seat, seatIndex) => {
                  const state = selected.has(seat.id) ? "SELECTED" : seat.status;
                  const isTabStop = focus.row === rowIndex && focus.seat === seatIndex;
                  return (
                    <button
                      key={seat.id}
                      ref={(element) => {
                        if (element) buttons.current.set(seat.id, element);
                        else buttons.current.delete(seat.id);
                      }}
                      type="button"
                      className="seat relative"
                      style={{ top: curve(seatIndex, row.seats.length) }}
                      data-state={state}
                      data-alone={alone.has(seat.label)}
                      tabIndex={isTabStop ? 0 : -1}
                      aria-pressed={state === "SELECTED"}
                      aria-disabled={state === "HELD" || state === "SOLD"}
                      aria-label={`${seat.label}, ${section.name}, ${money(section.price)}, ${STATE_TEXT[state]}${alone.has(seat.label) ? ", would be left alone" : ""}`}
                      onFocus={() => setFocus({ row: rowIndex, seat: seatIndex })}
                      onKeyDown={(event) => move(event, rowIndex, seatIndex)}
                      onClick={() => (state === "FREE" || state === "SELECTED") && onToggle(seat)}
                    >
                      {state === "SOLD" ? "×" : seat.number}
                    </button>
                  );
                })}
                <span aria-hidden className="min-w-6 px-1 text-center font-bold max-sm:hidden">{row.label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SeatLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 [--seat:1.5rem]" aria-label="What the seats mean">
      {(["FREE", "SELECTED", "HELD", "SOLD"] as const).map((state) => (
        <li key={state} className="flex items-center gap-2">
          <span aria-hidden className="seat cursor-default!" data-state={state} style={{ "--paper": "var(--card)" } as React.CSSProperties}>
            {state === "SOLD" ? "×" : "7"}
          </span>
          {{ FREE: "Free", SELECTED: "Yours", HELD: "On hold", SOLD: "Sold" }[state]}
        </li>
      ))}
    </ul>
  );
}
