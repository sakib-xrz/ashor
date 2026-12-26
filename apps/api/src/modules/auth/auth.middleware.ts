import type { RequestHandler } from "express";
import type { Role } from "../../generated/prisma/enums.ts";
import { env } from "../../lib/env.ts";
import { AppError } from "../../lib/errors.ts";
import { ACCESS_COOKIE, readAccessToken, type SessionUser } from "./auth.service.ts";

declare module "express-serve-static-core" {
  interface Request {
    user?: SessionUser;
  }
}

/** Reads the session from the httpOnly cookie, or from a Bearer header for API clients and tests. */
export const requireUser: RequestHandler = async (req, _res, next) => {
  const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const session = await readAccessToken(bearer ?? req.cookies?.[ACCESS_COOKIE]);
  if (!session) throw new AppError(401, "SIGN_IN_REQUIRED", "Please sign in.");
  req.user = session.user;
  next();
};

export const requireRole =
  (role: Role): RequestHandler =>
  (req, _res, next) => {
    if (req.user?.role !== role) throw new AppError(403, "FORBIDDEN", "You do not have access to this.");
    next();
  };

/** With SameSite=Lax this is the second lock against cross-site requests that change something. */
export const requireSameOrigin: RequestHandler = (req, _res, next) => {
  const { origin } = req.headers;
  const isRead = req.method === "GET" || req.method === "HEAD";
  if (!isRead && origin && origin !== env.WEB_ORIGIN) {
    throw new AppError(403, "WRONG_ORIGIN", "This request came from another site.");
  }
  next();
};
