import { Router } from "express";
import * as events from "./events.controller.ts";
import { requireUser } from "../auth/auth.middleware.ts";

export const eventsRouter = Router();
eventsRouter.get("/", events.listEvents);
eventsRouter.get("/:id/seats", requireUser, events.getSeats);
