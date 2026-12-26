import { z } from "zod";
import { notFound } from "./errors.ts";

/** A malformed id cannot exist, so it answers 404 like any other unknown id. */
export function idParam(value: unknown, what: string): string {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}
