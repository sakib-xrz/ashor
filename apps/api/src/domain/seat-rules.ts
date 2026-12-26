/** Seat selection rules. Pure functions over the state of the rows involved. */

export interface RowState {
  label: string;
  section: string;
  /** Every seat of the row in order. The ends of the array are walls. */
  seats: { id: string; label: string; taken: boolean }[];
}

export interface Violation {
  ruleId: "MAX_SEATS" | "LONELY_SEAT" | "SEAT_TAKEN" | "UNKNOWN_SEAT";
  seats: string[];
  message: string;
}

/** Indexes of free seats with no free neighbour. */
function lonelyIndexes(taken: boolean[]): number[] {
  const blocked = (i: number) => i < 0 || i >= taken.length || taken[i]!;
  return taken.flatMap((isTaken, i) => (!isTaken && blocked(i - 1) && blocked(i + 1) ? [i] : []));
}

/** Seats this selection would newly leave alone. Seats that were already alone do not count. */
export function newLonelySeats(row: RowState, selected: ReadonlySet<string>): string[] {
  const before = row.seats.map((s) => s.taken);
  const after = row.seats.map((s) => s.taken || selected.has(s.id));
  const alreadyLonely = new Set(lonelyIndexes(before));
  return lonelyIndexes(after)
    .filter((i) => !alreadyLonely.has(i))
    .map((i) => row.seats[i]!.label);
}

/** Lengths of the runs of consecutive free seats. */
export function freeRuns(taken: boolean[]): number[] {
  const runs: number[] = [];
  let length = 0;
  for (const isTaken of [...taken, true]) {
    if (!isTaken) length += 1;
    else if (length > 0) {
      runs.push(length);
      length = 0;
    }
  }
  return runs;
}

/**
 * Can `count` seats be taken from these runs without leaving a new lonely seat?
 *
 * From a run of length L any number works except L - 1, which always strands one seat
 * (a run of 1 was already lonely, so it may be left or taken). That makes this a small
 * subset-sum: `reachable` holds every total that can be taken from the runs seen so far.
 */
export function hasCompliantSelection(runs: number[], count: number): boolean {
  let reachable = new Set([0]);
  for (const length of runs) {
    const next = new Set<number>();
    for (const total of reachable) {
      for (let take = 0; take <= Math.min(length, count - total); take++) {
        if (length > 1 && take === length - 1) continue;
        next.add(total + take);
      }
    }
    reachable = next;
    if (reachable.has(count)) return true;
  }
  return reachable.has(count);
}
