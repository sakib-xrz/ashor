import { Router } from "express";
import * as organizer from "./organizer.controller.ts";
import { requireUser, requireRole } from "../auth/auth.middleware.ts";

export const organizerRouter = Router();
organizerRouter.use(requireUser, requireRole("ORGANIZER"));
organizerRouter.get("/events", organizer.listEvents);
organizerRouter.get("/events/:id/reports/revenue", organizer.revenue);
organizerRouter.get("/events/:id/reports/sections", organizer.sections);
organizerRouter.get("/events/:id/reports/bookings", organizer.bookings);
organizerRouter.get("/events/:id/problems", organizer.problems);
