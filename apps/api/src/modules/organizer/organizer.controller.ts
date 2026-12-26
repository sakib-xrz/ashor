import type { Request, RequestHandler } from "express";
import * as reports from "./organizer.service.ts";
import { parseEventId } from "../events/events.validation.ts";
import { bookingFilters, dateRange } from "./organizer.validation.ts";

const ownEvent = async (req: Request): Promise<string> => (await reports.requireOwnEvent(parseEventId(req.params.id), req.user!.id)).id;

export const listEvents: RequestHandler = async (req, res) => {
  res.json({ events: await reports.listOwnEvents(req.user!.id) });
};

export const revenue: RequestHandler = async (req, res) => {
  res.json(await reports.revenueByDay(await ownEvent(req), dateRange.parse(req.query)));
};

export const sections: RequestHandler = async (req, res) => {
  res.json({ sections: await reports.salesBySection(await ownEvent(req), dateRange.parse(req.query)) });
};

export const bookings: RequestHandler = async (req, res) => {
  const filter = bookingFilters.parse(req.query);
  res.json(await reports.searchBookings(await ownEvent(req), { ...dateRange.parse(req.query), ...filter }));
};

export const problems: RequestHandler = async (req, res) => {
  res.json({ payments: await reports.paymentProblems(await ownEvent(req)) });
};
