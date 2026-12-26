import type { RequestHandler } from "express";
import { checkReadiness } from "./health.service.ts";

export const health: RequestHandler = (_req, res) => {
  res.json({ ok: true });
};

export const ready: RequestHandler = async (_req, res) => {
  await checkReadiness();
  res.json({ ok: true });
};
