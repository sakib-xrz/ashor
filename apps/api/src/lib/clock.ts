/**
 * The only source of the current time for business rules.
 * Tests replace it with setClock(); nothing else may call `new Date()` for a rule,
 * and SQL receives the time as a parameter instead of using now().
 */
let source: () => Date = () => new Date();

export function now(): Date {
  return source();
}

export function setClock(at: Date | string | null): void {
  if (at === null) source = () => new Date();
  else {
    const fixed = new Date(at).getTime();
    source = () => new Date(fixed);
  }
}
