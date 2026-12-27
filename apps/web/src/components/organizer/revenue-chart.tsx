"use client";

import { useState } from "react";
import { money } from "@/lib/format";
import type { RevenueReport } from "@/lib/types";

const dayText = (day: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`));

/** One bar per business day. Days without sales keep their place, so gaps are visible. */
export function RevenueChart({ report }: { report: RevenueReport }) {
  const { days, totals } = report;
  const [active, setActive] = useState<number | null>(null);
  const top = Math.max(...days.map((d) => d.revenue), 1);
  const shown = active === null ? null : days[active];
  const labelEvery = Math.max(1, Math.ceil(days.length / 6));

  return (
    <div className="mt-4">
      <p className="min-h-16" aria-live="polite">
        <span className="block text-5xl leading-none font-extrabold [font-stretch:75%]">{money(shown ? shown.revenue : totals.revenue)}</span>
        <span className="mt-1 block text-muted-foreground">
          {shown ? dayText(shown.day, { weekday: "long", day: "numeric", month: "long" }) : "Whole period"}: {(shown ?? totals).bookings.toLocaleString("en-IN")} bookings, {money((shown ?? totals).refunds)} refunded
        </span>
      </p>
      <div
        className="mt-4 flex h-52 items-stretch border-b-2 border-foreground"
        role="group"
        aria-label="Revenue per day. Use the left and right arrow keys."
        tabIndex={0}
        onMouseLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          setActive(Math.min(Math.max((active ?? (step > 0 ? -1 : days.length)) + step, 0), days.length - 1));
        }}
      >
        {days.map((day, i) => (
          <div key={day.day} className="flex min-w-0 flex-1 items-end justify-center" onMouseEnter={() => setActive(i)} onClick={() => setActive(i)}>
            <div className={active === i ? "w-[84%] bg-primary" : "w-[84%] bg-foreground"} style={{ height: day.revenue === 0 ? 0 : `max(3px, ${(day.revenue / top) * 100}%)` }} />
          </div>
        ))}
      </div>
      <div className="relative mt-1.5 h-6 text-muted-foreground" aria-hidden>
        {days.map((day, i) =>
          i % labelEvery === 0 && i <= days.length - labelEvery / 2 ? (
            <span key={day.day} className="absolute whitespace-nowrap" style={{ left: `${(i / days.length) * 100}%` }}>{dayText(day.day)}</span>
          ) : null,
        )}
      </div>
      <div className="sr-only">
      <table>
        <caption>Revenue per day</caption>
        <thead><tr><th>Day</th><th>Revenue</th><th>Bookings</th><th>Refunds</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{dayText(d.day)}</td><td>{money(d.revenue)}</td><td>{d.bookings}</td><td>{money(d.refunds)}</td></tr>)}</tbody>
      </table>
      </div>
    </div>
  );
}
