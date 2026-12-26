import { Router } from "express";
import * as health from "./health.controller.ts";

export const healthRouter = Router();
healthRouter.get("/health", health.health);
healthRouter.get("/ready", health.ready);
