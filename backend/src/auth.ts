import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type pg from "pg";

export type Role = "dispatcher" | "driver";

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  role: Role;
  driverId: string | null;
};

type SessionPayload = SessionUser & { exp: number };

const COOKIE = "fleet_session";
const MAX_AGE_SEC = 60 * 60 * 12;

function sessionSecret(): string {
  return process.env.SESSION_SECRET || "local-fleet-session";
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const next = scryptSync(password, salt, 64);
  const current = Buffer.from(hash, "hex");
  return current.length === next.length && timingSafeEqual(current, next);
}

function sign(body: string): string {
  return createHmac("sha256", sessionSecret()).update(body).digest("base64url");
}

function encodeSession(user: SessionUser): string {
  const payload: SessionPayload = { ...user, exp: Date.now() + MAX_AGE_SEC * 1000 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodeSession(token: string): SessionUser | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = sign(body);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload.id || !payload.exp || payload.exp < Date.now()) return null;
    return {
      id: payload.id,
      username: payload.username,
      name: payload.name,
      role: payload.role,
      driverId: payload.driverId ?? null,
    };
  } catch {
    return null;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header.split(";").map((part) => {
      const [key, ...rest] = part.trim().split("=");
      return [key, decodeURIComponent(rest.join("="))];
    }),
  );
}

export function setSessionCookie(response: Response, user: SessionUser) {
  const token = encodeSession(user);
  response.setHeader(
    "Set-Cookie",
    `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${MAX_AGE_SEC}`,
  );
}

export function clearSessionCookie(response: Response) {
  response.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

export function readSession(request: Request): SessionUser | null {
  const token = parseCookies(request.headers.cookie)[COOKIE];
  if (!token) return null;
  return decodeSession(token);
}

export function createWsTicket(user: SessionUser): string {
  const exp = Date.now() + 60_000;
  const body = Buffer.from(JSON.stringify({ ...user, exp, kind: "ws" })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readTicket(token: string): SessionUser | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = sign(body);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload & { kind?: string };
    if (payload.kind !== "ws" || !payload.id || payload.exp < Date.now()) return null;
    return {
      id: payload.id,
      username: payload.username,
      name: payload.name,
      role: payload.role,
      driverId: payload.driverId ?? null,
    };
  } catch {
    return null;
  }
}

export function requireUser(request: Request, response: Response, next: NextFunction) {
  const user = readSession(request);
  if (!user) {
    response.status(401).json({ error: "Sign in required." });
    return;
  }
  request.user = user;
  next();
}

export function requireRole(role: Role) {
  return (request: Request, response: Response, next: NextFunction) => {
    const user = request.user ?? readSession(request);
    if (!user) {
      response.status(401).json({ error: "Sign in required." });
      return;
    }
    if (user.role !== role) {
      response.status(403).json({ error: "This role cannot use that action." });
      return;
    }
    request.user = user;
    next();
  };
}

export function requireSimulator(request: Request, response: Response, next: NextFunction) {
  const expected = process.env.SIMULATOR_KEY || "local-simulator-key";
  const header = request.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || token !== expected) {
    response.status(401).json({ error: "Simulator credential required." });
    return;
  }
  next();
}

export async function findUserByUsername(pool: pg.Pool, username: string) {
  const result = await pool.query<{
    id: string;
    username: string;
    name: string;
    role: Role;
    driver_id: string | null;
    password_hash: string;
  }>("SELECT id, username, name, role, driver_id, password_hash FROM users WHERE username = $1", [
    username.trim().toLowerCase(),
  ]);
  return result.rows[0] ?? null;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: SessionUser;
  }
}
