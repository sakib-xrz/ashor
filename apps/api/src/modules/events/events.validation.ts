import { idParam } from "../../lib/params.ts";

export const parseEventId = (value: unknown) => idParam(value, "Event");
