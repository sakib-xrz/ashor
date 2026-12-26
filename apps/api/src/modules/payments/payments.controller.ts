import type { RequestHandler } from "express";
import { pay } from "../../gateway/gateway.ts";
import { env } from "../../lib/env.ts";
import * as payments from "./payments.service.ts";
import { paymentBody } from "./payments.validation.ts";

export const getPayment: RequestHandler = async (req, res) => {
  res.json({ ...(await payments.gatewayPayment(String(req.params.ref), req.user!.id)), lateSeconds: env.GATEWAY_LATE_SECONDS });
};

export const submitPayment: RequestHandler = async (req, res) => {
  const { action } = paymentBody.parse(req.body);
  await pay(await payments.gatewayPayment(String(req.params.ref), req.user!.id), action);
  res.status(202).json({ accepted: true });
};

export const receiveWebhook: RequestHandler = async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  res.json(await payments.receiveWebhook(raw, { timestamp: req.get("X-Timestamp"), signature: req.get("X-Signature") }));
};
