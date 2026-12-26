import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import type { Violation } from "../domain/seat-rules.ts";
import { log } from "./log.ts";

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly violations?: Violation[],
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found.`);

export const unknownRoute: RequestHandler = () => {
  throw notFound("Route");
};

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof AppError) {
    const { code, message, violations } = error;
    res.status(error.status).json({ error: { code, message, ...(violations && { violations }) } });
    return;
  }
  if (error instanceof ZodError) {
    const fields = error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    res.status(400).json({ error: { code: "INVALID_INPUT", message: fields[0]?.message ?? "Invalid input.", fields } });
    return;
  }
  // Errors raised by Express body parsing carry their own 4xx status.
  if (typeof error?.status === "number" && error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: { code: "BAD_REQUEST", message: "The request could not be read." } });
    return;
  }
  log.error({ err: error, method: req.method, path: req.path }, "unhandled error");
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
};
