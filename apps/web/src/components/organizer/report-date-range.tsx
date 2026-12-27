"use client";

import { addDays, format, parseISO, subDays } from "date-fns";
import { CalendarDays, ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DateRange } from "@/lib/api";

const display = (day: Date) => format(day, "d MMM yyyy");

export function ReportDateRange({ range, onChange }: { range: DateRange; onChange: (range: DateRange) => void }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<Date>();
  const [months, setMonths] = useState(1);
  // Report keys represent calendar days in the event's timezone. Avoid converting them through UTC.
  const from = parseISO(range.from);
  const to = parseISO(range.to);

  return (
    <div className="grid max-w-full gap-1.5">
      <Label htmlFor="report-dates" className="text-base">Date range</Label>
      <Popover open={open} onOpenChange={(next) => {
        setStart(undefined);
        if (next) setMonths(window.matchMedia("(min-width: 768px)").matches ? 2 : 1);
        setOpen(next);
      }}>
        <PopoverTrigger asChild>
          <Button id="report-dates" variant="outline" className="justify-start border-input bg-card px-3 font-normal aria-expanded:text-foreground">
            <CalendarDays aria-hidden />
            {display(from)} – {display(to)}
            <ChevronDown className="ml-auto" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" collisionPadding={10} aria-label="Choose report dates"
          className="max-h-(--radix-popover-content-available-height) w-auto max-w-[calc(100vw-20px)] gap-0 overflow-auto border border-foreground p-1">
          <Calendar
            mode="range"
            required
            resetOnSelect
            autoFocus
            numberOfMonths={months}
            defaultMonth={from}
            showOutsideDays={false}
            className="[--cell-size:clamp(2rem,10vw,2.25rem)] md:[--cell-size:2.5rem]"
            selected={start ? { from: start, to: undefined } : { from, to }}
            disabled={start && { before: subDays(start, 366), after: addDays(start, 366) }}
            onSelect={(next) => {
              if (!next.from || !next.to) return setStart(next.from);
              onChange({ from: format(next.from, "yyyy-MM-dd"), to: format(next.to, "yyyy-MM-dd") });
              setStart(undefined);
              setOpen(false);
            }}
          />
          <p role="status" className="border-t px-2 py-1.5 text-center text-muted-foreground">
            {start ? `From ${display(start)} · Choose an end date` : "Choose a start date, then an end date"}
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
