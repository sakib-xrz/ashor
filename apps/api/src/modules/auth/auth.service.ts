import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { jwtVerify, SignJWT } from "jose";
import type { Role } from "../../generated/prisma/enums.ts";
import { db, isUniqueViolation } from "../../lib/db.ts";
import { env } from "../../lib/env.ts";
import { AppError } from "../../lib/errors.ts";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const jwtKey = new TextEncoder().encode(env.JWT_SECRET);

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt, 64)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(":");
  const actual = await scrypt(password, Buffer.from(salt, "hex"), 64);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Tokens are security machinery, not a business rule, so they use real time and not the test clock.
export async function signAccessToken(user: SessionUser): Promise<string> {
  return new SignJWT({ email: user.email, name: user.name, role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_SECONDS}s`)
    .sign(jwtKey);
}

export async function readAccessToken(token: string | undefined): Promise<{ user: SessionUser; expiresAt: Date } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, jwtKey, { algorithms: ["HS256"] });
    return {
      user: {
        id: payload.sub!,
        email: payload.email as string,
        name: payload.name as string,
        role: payload.role as Role,
      },
      expiresAt: new Date(payload.exp! * 1000),
    };
  } catch {
    return null;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function issueRefreshToken(userId: string, familyId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_SECONDS * 1000);
  await db.refreshToken.create({ data: { userId, familyId, tokenHash: hashToken(token), expiresAt } });
  return token;
}

const publicUser = ({ id, email, name, role }: SessionUser): SessionUser => ({ id, email, name, role });

async function startSession(user: SessionUser, familyId: string = randomUUID()) {
  return {
    user: publicUser(user),
    accessToken: await signAccessToken(user),
    refreshToken: await issueRefreshToken(user.id, familyId),
  };
}

/** Public sign-up always creates customers. Organizers are created by seeding or loading a venue. */
export async function register(input: { email: string; name: string; password: string }) {
  try {
    const user = await db.user.create({
      data: { email: input.email, name: input.name, passwordHash: await hashPassword(input.password) },
    });
    return await startSession(user);
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists.");
    throw error;
  }
}

const decoyHash = hashPassword(randomUUID());

export async function login(input: { email: string; password: string }) {
  const user = await db.user.findUnique({ where: { email: input.email } });
  // Always verify something, so timing does not reveal which emails exist.
  const matches = await passwordMatches(input.password, user?.passwordHash ?? (await decoyHash));
  if (!user || !matches) throw new AppError(401, "WRONG_CREDENTIALS", "The email or password is not correct.");
  return startSession(user);
}

/** Each refresh token works once. Seeing one again means it leaked, so the whole session family ends. */
export async function refresh(token: string | undefined) {
  const expired = new AppError(401, "SESSION_EXPIRED", "Your session has ended. Please sign in again.");
  if (!token) throw expired;
  const stored = await db.refreshToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!stored || stored.expiresAt <= new Date()) {
    throw expired;
  }
  const claimed = await db.refreshToken.updateMany({
    where: { id: stored.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count === 0) {
    // Two tabs may refresh at the same moment. Within a few seconds that is a race, not a theft.
    const isRace = stored.usedAt === null || Date.now() - stored.usedAt.getTime() < 10_000;
    if (!isRace) {
      await db.refreshToken.deleteMany({ where: { familyId: stored.familyId } });
      throw expired;
    }
  }
  return startSession(stored.user, stored.familyId);
}

export async function logout(token: string | undefined): Promise<void> {
  if (token) {
    const stored = await db.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (stored) await db.refreshToken.deleteMany({ where: { familyId: stored.familyId } });
  }
}
