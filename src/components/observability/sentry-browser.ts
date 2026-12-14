import { captureException, init, withScope } from "@sentry/nextjs";

import { DATA_COLLECTION, prepareEvent } from "@/domain/observability/config";
import { scrubEvent } from "@/domain/observability/scrub";

/**
 * F-005 (plan D-1): the browser SDK, in its own chunk, loaded by `ErrorReporter` only after the
 * first error. Errors only (D-6): no tracing, replay, feedback or sessions. Sentry's own global
 * handlers are off because `ErrorReporter` already listens and caps the events per page.
 */

export interface BrowserSentryConfig {
  dsn: string;
  environment: string;
  release: string;
}

export interface BrowserReporter {
  capture(error: unknown): void;
}

const SKIPPED_INTEGRATIONS = new Set(["GlobalHandlers", "BrowserSession", "BrowserTracing"]);

export function startBrowserSentry({ dsn, environment, release }: BrowserSentryConfig) {
  init({
    dsn,
    environment,
    release,
    dataCollection: DATA_COLLECTION,
    integrations: (defaults) =>
      defaults.filter((integration) => !SKIPPED_INTEGRATIONS.has(integration.name)),
    // Errors from browser extensions are not the shop's.
    denyUrls: [/^chrome-extension:\/\//, /^moz-extension:\/\//, /^safari-web-extension:\/\//],
    beforeSend: (event) => prepareEvent(event, scrubEvent),
  });
  return {
    capture(error: unknown) {
      withScope((scope) => {
        // CA-1: the page path (the query string never leaves: it can carry personal data).
        scope.setTag("route", window.location.pathname);
        captureException(error);
      });
    },
  } satisfies BrowserReporter;
}
