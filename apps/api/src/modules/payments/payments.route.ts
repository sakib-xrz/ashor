import { raw, Router } from "express";
import * as payments from "./payments.controller.ts";
import { requireUser, requireRole } from "../auth/auth.middleware.ts";

export const paymentsRouter = Router();
const customer = [requireUser, requireRole("CUSTOMER")];
paymentsRouter.get("/gateway/payments/:ref", customer, payments.getPayment);
paymentsRouter.post("/gateway/payments/:ref", customer, payments.submitPayment);

export const webhookRouter = Router();
webhookRouter.post("/webhooks/payment", raw({ type: () => true, limit: "64kb" }), payments.receiveWebhook);
