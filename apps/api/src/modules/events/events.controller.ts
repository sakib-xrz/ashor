import type { RequestHandler } from "express";
import * as events from "./events.service.ts";
import { parseEventId } from "./events.validation.ts";

export const listEvents: RequestHandler = async (_req, res) => {
  res.json({ events: await events.listEvents() });
};

export const getSeats: RequestHandler = async (req, res) => {
  const eventId = parseEventId(req.params.id);
  await events.requireVisibleEvent(req.user!, eventId);
  res.json(await events.getSeatMap(eventId));
};
