import { Router } from "express";
import * as bookings from "./bookings.controller.ts";
import { requireUser, requireRole } from "../auth/auth.middleware.ts";

export const bookingsRouter = Router();
const customer = [requireUser, requireRole("CUSTOMER")];

bookingsRouter.post("/holds", customer, bookings.create);
bookingsRouter.get("/bookings", customer, bookings.list);
bookingsRouter.get("/bookings/:id", customer, bookings.get);
bookingsRouter.put("/bookings/:id/coupon", customer, bookings.setCoupon);
bookingsRouter.post("/bookings/:id/release", customer, bookings.release);
bookingsRouter.post("/bookings/:id/cancel", customer, bookings.cancel);
bookingsRouter.post("/bookings/:id/payments", customer, bookings.startPayment);
