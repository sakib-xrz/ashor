/** Poisha to taka, with South Asian digit grouping. Decimals show only when there are any. */
export function money(poisha: number): string {
  const digits = poisha % 100 === 0 ? 0 : 2;
  return `৳${(poisha / 100).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function dateParts(iso: string, timeZone: string) {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(new Date(iso));
  return {
    weekday: part({ weekday: "long" }),
    day: part({ day: "numeric" }),
    month: part({ month: "long" }),
    year: part({ year: "numeric" }),
    time: new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/, "\u00a0"),
  };
}

export function longDate(iso: string, timeZone: string): string {
  const { weekday, day, month, year, time } = dateParts(iso, timeZone);
  return `${weekday}, ${day} ${month} ${year}, ${time}`;
}

export function shortDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** Section colours come from the order of the data, so any venue gets them without code changes. */
export const paper = (index: number) => ({ "--paper": `var(--paper-${(index % 6) + 1})` }) as React.CSSProperties;

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
