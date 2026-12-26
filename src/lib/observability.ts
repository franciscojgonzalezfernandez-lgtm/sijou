import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

import { scrubString } from "@/domain/observability/scrub";

/**
 * F-005: the one place server code reports to Sentry by hand. Errors thrown from a request are
 * already captured by `onRequestError` (src/instrumentation.ts); this is for failures that are
 * handled but must be known, and for the CA-3 alerts.
 */

/** CA-3 alerts: a Sentry alert rule emails every event tagged `alert` (D-3). */
export type AlertKind = "stripe-webhook" | "email-failed" | "reservation-cancel";

/** Waits for the event to leave before the function ends; never throws (spec: edge cases). */
function flushInBackground() {
  const flush = () => Sentry.flush(2000).then(() => undefined);
  try {
    after(flush);
  } catch {
    // Outside a request (a script or a test): flush now, in the background.
    void flush().catch(() => undefined);
  }
}

/** Reports a handled error. Without Sentry it goes to the server log, scrubbed. */
export function captureError(error: unknown, extra?: Record<string, unknown>): void {
  if (!Sentry.isInitialized()) {
    console.error(scrubString(String(error)));
    return;
  }
  Sentry.captureException(error, extra ? { extra } : undefined);
  flushInBackground();
}

/**
 * CA-3: a failure someone has to look at now (a Stripe webhook that failed, an email marked as
 * failed after its retries). Logged in every case; sent to Sentry as a `fatal` event tagged
 * `alert=<kind>` when Sentry is on. It only reports: it never changes the caller's outcome.
 */
export function reportAlert(
  kind: AlertKind,
  message: string,
  extra?: Record<string, unknown>,
): void {
  console.error(`[alert:${kind}] ${scrubString(message)}`);
  if (!Sentry.isInitialized()) return;
  Sentry.captureMessage(message, { level: "fatal", tags: { alert: kind }, extra });
  flushInBackground();
}
