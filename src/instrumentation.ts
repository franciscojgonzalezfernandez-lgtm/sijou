import * as Sentry from "@sentry/nextjs";

import { DATA_COLLECTION, prepareEvent, sentryLabels } from "@/domain/observability/config";
import { scrubEvent } from "@/domain/observability/scrub";

/**
 * F-005 CA-1: server errors go to Sentry (EU region). Without SENTRY_DSN (local, CI, forks)
 * nothing starts and the app runs as before. Errors only (D-6): no tracing, so transactions are
 * dropped and no OpenTelemetry spans are sampled.
 */
export function register() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn || process.env.NEXT_RUNTIME !== "nodejs") return;
  Sentry.init({
    dsn,
    ...sentryLabels(process.env),
    dataCollection: DATA_COLLECTION,
    tracesSampleRate: 0,
    // CA-2: route tag, then the personal data scrubber, on every event.
    beforeSend: (event) => prepareEvent(event, scrubEvent),
    beforeSendTransaction: () => null,
  });
}

/**
 * Every error from a page, Server Action, Route Handler or the proxy, with its route template.
 * Next's own control flow (notFound, redirect) is ignored by the SDK. A no-op without a DSN.
 */
export const onRequestError = Sentry.captureRequestError;
