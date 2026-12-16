/**
 * F-052 CA-3 (plan D-1 to D-4): spam checks without a CAPTCHA. A signed stamp says when the form
 * was served, a hidden field catches bots that fill everything, and a limit per IP stops floods.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const MIN_SECONDS = 3;
export const MAX_AGE_SECONDS = 24 * 60 * 60;
export const LIMIT_PER_HOUR = 5;

const sign = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("base64url");

/** The stamp put in the form when the page is served. */
export function createStamp(secret: string, now: Date): string {
  const time = String(now.getTime());
  return `${time}.${sign(secret, `contact-stamp:${time}`)}`;
}

/** Seconds since the stamp was made, or null when it was not made by this server. */
export function stampAge(secret: string, stamp: unknown, now: Date): number | null {
  if (typeof stamp !== "string") return null;
  const [time = "", signature = ""] = stamp.split(".");
  const expected = Buffer.from(sign(secret, `contact-stamp:${time}`));
  const given = Buffer.from(signature);
  if (
    !/^\d+$/.test(time) ||
    given.length !== expected.length ||
    !timingSafeEqual(given, expected)
  ) {
    return null;
  }
  return (now.getTime() - Number(time)) / 1000;
}

/** D-3: what is kept of the IP, so that it can be counted but not read back. */
export function ipKey(secret: string, ip: string): string {
  return sign(secret, `contact-ip:${ip}`);
}

/** The client's IP as Vercel passes it: the first address of `x-forwarded-for`. */
export function clientIp(forwardedFor: string | null, realIp: string | null): string {
  return forwardedFor?.split(",")[0]?.trim() || realIp?.trim() || "unknown";
}

export type SpamVerdict = "ok" | "bot" | "limited";

/** D-4: a bot is answered as if it had worked; a person over the limit is told. */
export function spamVerdict(check: {
  honeypot: unknown;
  ageSeconds: number | null;
  sentLastHour: number;
}): SpamVerdict {
  if (typeof check.honeypot === "string" && check.honeypot.trim() !== "") return "bot";
  if (check.ageSeconds === null || check.ageSeconds < MIN_SECONDS) return "bot";
  if (check.ageSeconds > MAX_AGE_SECONDS) return "bot";
  if (check.sentLastHour >= LIMIT_PER_HOUR) return "limited";
  return "ok";
}
