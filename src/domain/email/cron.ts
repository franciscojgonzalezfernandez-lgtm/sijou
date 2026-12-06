import { createHash, timingSafeEqual } from "node:crypto";

/**
 * F-006 D-3: the schedule calls the outbox route with `Authorization: Bearer <CRON_SECRET>`.
 * Without a secret (16+ characters) nobody may call it. Hashes make the comparison constant-time
 * whatever the lengths.
 */
export function isCronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !header) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}
