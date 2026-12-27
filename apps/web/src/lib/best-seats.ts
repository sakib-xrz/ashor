import type { MapSection } from "./types";

/**
 * Suggests `count` seats next to each other: weighing distance from the stage against distance from the centre.
 * Prefers places that leave no single seat alone. The server still checks the choice.
 */
export function findBestSeats(sections: MapSection[], count: number): string[] | null {
  let best: { ids: string[]; score: number } | null = null;
  let rowIndex = 0;
  for (const section of sections) {
    for (const { seats } of section.rows) {
      const isFree = (i: number) => seats[i]?.status === "FREE";
      const isLonely = (i: number, away: number) => isFree(i) && !isFree(i + away);
      for (let start = 0; start + count <= seats.length; start++) {
        const group = seats.slice(start, start + count);
        if (group.some((s) => s.status !== "FREE")) continue;
        const strands = isLonely(start - 1, -1) || isLonely(start + count, 1);
        const fromCentre = Math.abs(start + (count - 1) / 2 - (seats.length - 1) / 2);
        const score = (strands ? 10_000 : 0) + rowIndex * 2 + fromCentre;
        if (!best || score < best.score) best = { ids: group.map((s) => s.id), score };
      }
      rowIndex += 1;
    }
  }
  return best?.ids ?? null;
}
