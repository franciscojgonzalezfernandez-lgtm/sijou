import { createHmac } from "node:crypto";

import config from "@payload-config";
import { sql } from "@payloadcms/db-postgres";
import { getPayload } from "payload";

import { ATTEMPT_WINDOW_MS, isLimited } from "@/domain/auth/auth";
import { serverEnv } from "@/env";

/** D-7: what is kept of an IP or an email, so that it can be counted but not read back. */
export function attemptKey(kind: "ip" | "email", value: string): string {
  return createHmac("sha256", serverEnv().PAYLOAD_SECRET)
    .update(`auth-${kind}:${value}`)
    .digest("base64url");
}

/**
 * CA-5: true when any of these keys has failed too often in the last 15 minutes (or, with
 * `limit`, has reached that many counted events, F-070 CA-2).
 */
export async function tooManyFailures(
  keys: readonly string[],
  now: Date,
  limit?: number,
): Promise<boolean> {
  const payload = await getPayload({ config });
  const since = new Date(now.getTime() - ATTEMPT_WINDOW_MS).toISOString();
  const { rows } = await payload.db.drizzle.execute<{ key: string; count: number }>(sql`
    SELECT key, count(*)::int AS count FROM auth_attempts
    WHERE key IN (${sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    )})
      AND at > ${since}
    GROUP BY key`);
  return rows.some((row) => isLimited(Number(row.count), limit));
}

/** One counted event (a failure, or a new checkout session) for each key; rows older than a day are dropped on the way. */
export async function recordFailure(keys: readonly string[], now: Date): Promise<void> {
  const payload = await getPayload({ config });
  const at = now.toISOString();
  await payload.db.drizzle.transaction(async (tx) => {
    for (const key of keys) {
      await tx.execute(sql`INSERT INTO auth_attempts (key, at) VALUES (${key}, ${at})`);
    }
    await tx.execute(
      sql`DELETE FROM auth_attempts WHERE at < ${new Date(now.getTime() - 86_400_000).toISOString()}`,
    );
  });
}
