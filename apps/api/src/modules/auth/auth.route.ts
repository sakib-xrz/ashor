import { Router } from "express";
import * as auth from "./auth.controller.ts";
import { requireUser } from "./auth.middleware.ts";

export const authRouter = Router();
authRouter.post("/register", auth.register);
authRouter.post("/login", auth.login);
authRouter.post("/refresh", auth.refresh);
authRouter.post("/logout", auth.logout);
authRouter.get("/me", requireUser, auth.me);
