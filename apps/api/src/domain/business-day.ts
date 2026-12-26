/** The calendar day of `at` in `timeZone`, as YYYY-MM-DD. */
export function businessDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** For DATE columns: midnight UTC of the business day. */
export function businessDate(at: Date, timeZone: string): Date {
  return new Date(`${businessDay(at, timeZone)}T00:00:00Z`);
}
