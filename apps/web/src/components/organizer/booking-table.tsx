"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LoadError } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, type DateRange } from "@/lib/api";
import { money, shortDateTime } from "@/lib/format";
import type { OrganizerEvent } from "@/lib/types";

const statuses: Record<string, string> = { ALL: "All", PAID: "Paid", CANCELLED: "Cancelled" };

export function BookingTable({ event, range }: { event: OrganizerEvent; range: DateRange }) {
  const [typed, setTyped] = useState("");
  const [filter, setFilter] = useState({ email: "", status: "ALL" });
  /** Cursors of the pages before this one, so "Newer" can go back. */
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilter((f) => (f.email === typed.trim() ? f : { ...f, email: typed.trim() }));
      setCursors([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const cursor = cursors.at(-1);
  const { data, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ["booking-search", event.id, range, filter, cursor],
    queryFn: () => api.bookingSearch(event.id, { ...range, email: filter.email, cursor, status: filter.status === "ALL" ? undefined : filter.status }),
    placeholderData: keepPreviousData,
  });

  return (
    <section aria-labelledby="bookings-title" className="mt-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="bookings-title">Bookings</h2>
        <div className="flex flex-wrap gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="search" className="text-base">Search by email</Label>
            <Input id="search" type="search" className="w-64 dark:bg-card" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="status" className="text-base">Status</Label>
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <Button id="status" variant="outline" className="w-36 justify-between border-input bg-card px-3 font-normal aria-expanded:text-foreground">
                  {statuses[filter.status]} <ChevronDown aria-hidden />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="start" sideOffset={4} className="z-50 min-w-36 rounded-lg bg-popover p-1 text-base shadow-md ring-1 ring-border">
                  <DropdownMenu.RadioGroup value={filter.status} onValueChange={(status) => { setFilter({ ...filter, status }); setCursors([]); }}>
                    {Object.entries(statuses).map(([value, label]) => (
                      <DropdownMenu.RadioItem key={value} value={value} className="flex min-h-10 cursor-pointer items-center justify-between rounded-md px-2 outline-none data-highlighted:bg-accent">
                        {label}
                        <DropdownMenu.ItemIndicator><Check className="size-4" /></DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>
      </div>
      {error && !data && <LoadError error={error} retry={() => void refetch()} what="booking list" />}
      {!data && !error && <Skeleton className="mt-4 h-72 w-full" />}
      {data?.bookings.length === 0 && <p className="mt-6 text-muted-foreground">No bookings match. Change the dates, the email or the status.</p>}
      {data && data.bookings.length > 0 && (
        <div className={isPlaceholderData ? "opacity-60" : undefined}>
          <Table className="mt-4 text-base">
            <TableHeader>
              <TableRow className="border-b-2 border-foreground hover:bg-transparent">
                {["Paid", "Email", "Seats", "Status"].map((h) => <TableHead key={h} className="font-bold">{h}</TableHead>)}
                <TableHead className="text-right font-bold">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.bookings.map((b) => (
                <TableRow key={b.id} className="border-foreground/20 hover:bg-secondary">
                  <TableCell>{shortDateTime(b.paidAt, event.timezone)}</TableCell>
                  <TableCell>{b.email}</TableCell>
                  <TableCell className="font-semibold">
                    {b.seats.map((s, i) => (
                      <span key={s.label}>
                        {i > 0 && ", "}
                        {s.cancelled ? <s aria-label={`${s.label} cancelled`} className="font-normal">{s.label}</s> : s.label}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell>{b.status === "PAID" ? (b.seats.some((s) => s.cancelled) ? "Partly cancelled" : "Paid") : "Cancelled"}</TableCell>
                  <TableCell className="text-right font-semibold">{money(b.payable)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-4 flex gap-3">
            <Button variant="outline" size="sm" disabled={cursors.length === 0} onClick={() => setCursors(cursors.slice(0, -1))}>Newer</Button>
            <Button variant="outline" size="sm" disabled={!data.nextCursor || isPlaceholderData} onClick={() => setCursors([...cursors, data.nextCursor!])}>Older</Button>
          </div>
        </div>
      )}
    </section>
  );
}
