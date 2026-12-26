import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { now } from "./lib/clock.ts";
import { errorHandler, unknownRoute } from "./lib/errors.ts";
import { log } from "./lib/log.ts";
import { requireSameOrigin, requireUser } from "./modules/auth/auth.middleware.ts";
import { authRouter } from "./modules/auth/auth.route.ts";
import { bookingsRouter } from "./modules/bookings/bookings.route.ts";
import { eventsRouter } from "./modules/events/events.route.ts";
import { healthRouter } from "./modules/health/health.route.ts";
import { organizerRouter } from "./modules/organizer/organizer.route.ts";
import { paymentsRouter, webhookRouter } from "./modules/payments/payments.route.ts";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback, linklocal, uniquelocal");
  app.use(helmet());
  app.use(pinoHttp({ logger: log, genReqId: (req) => String(req.headers["x-request-id"] ?? randomUUID()) }));
  app.use((_req, res, next) => {
    // Browsers count down against this, never against their own clock.
    res.set("X-Server-Time", now().toISOString());
    res.set("Cache-Control", "no-store");
    next();
  });

  app.use(healthRouter);
  // Webhook signatures cover the raw bytes, before JSON parsing.
  app.use(webhookRouter);
  app.use(express.json({ limit: "64kb" }), cookieParser(), requireSameOrigin);
  app.use("/auth", authRouter);
  app.use("/events", eventsRouter);
  app.use("/organizer", organizerRouter);
  app.use(bookingsRouter);
  app.use(paymentsRouter);
  app.use(requireUser, unknownRoute);
  app.use(errorHandler);
  return app;
}
