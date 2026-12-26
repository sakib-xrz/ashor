import type { CookieOptions, RequestHandler, Response } from "express";
import { env } from "../../lib/env.ts";
import { limitPerMinute } from "../../lib/rate-limit.ts";
import { AppError } from "../../lib/errors.ts";
import * as auth from "./auth.service.ts";
import { loginBody, registerBody } from "./auth.validation.ts";

const limitLogins = (ip: string | undefined) =>
  limitPerMinute(`login:${ip}`, env.LOGIN_LIMIT_PER_MINUTE, "Too many attempts. Please wait a minute.");

const cookie = (path: string, seconds: number): CookieOptions => ({
  httpOnly: true,
  sameSite: "lax",
  secure: env.COOKIE_SECURE,
  path,
  maxAge: seconds * 1000,
});

function sendSession(res: Response, session: Awaited<ReturnType<typeof auth.login>>, status = 200) {
  res.cookie(auth.ACCESS_COOKIE, session.accessToken, cookie("/", env.ACCESS_TOKEN_SECONDS));
  res.cookie(auth.REFRESH_COOKIE, session.refreshToken, cookie("/", env.REFRESH_TOKEN_SECONDS));
  res.status(status).json({ user: session.user });
}

function clearSession(res: Response): void {
  res.clearCookie(auth.ACCESS_COOKIE, { path: "/" });
  res.clearCookie(auth.REFRESH_COOKIE, { path: "/" });
}

export const register: RequestHandler = async (req, res) => {
  await limitLogins(req.ip);
  const input = registerBody.parse(req.body);
  sendSession(res, await auth.register(input), 201);
};

export const login: RequestHandler = async (req, res) => {
  await limitLogins(req.ip);
  const input = loginBody.parse(req.body);
  sendSession(res, await auth.login(input));
};

export const refresh: RequestHandler = async (req, res) => {
  const token = req.cookies[auth.REFRESH_COOKIE];
  try {
    sendSession(res, await auth.refresh(token));
  } catch (error) {
    if (token && error instanceof AppError && error.code === "SESSION_EXPIRED") clearSession(res);
    throw error;
  }
};

export const logout: RequestHandler = async (req, res) => {
  await auth.logout(req.cookies[auth.REFRESH_COOKIE]);
  clearSession(res);
  res.status(204).end();
};

export const me: RequestHandler = (req, res) => {
  res.json({ user: req.user });
};
