"use client";

import { useEffect } from "react";

import { MAX_BROWSER_EVENTS } from "@/domain/observability/config";

import type { BrowserReporter, BrowserSentryConfig } from "./sentry-browser";

/**
 * F-005 CA-1 and CA-5 (plan D-1): browser errors reach Sentry without Sentry in the initial
 * JavaScript. This island only listens; the SDK is a separate chunk, downloaded the first time
 * something fails, and the errors seen until then wait for it.
 */

let config: BrowserSentryConfig | undefined;
let reporter: Promise<BrowserReporter> | undefined;
let sent = 0;
const seen = new WeakSet<object>();

function load(current: BrowserSentryConfig): Promise<BrowserReporter> {
  reporter ??= import("./sentry-browser").then(({ startBrowserSentry }) =>
    startBrowserSentry(current),
  );
  return reporter;
}

/**
 * Reports an error from the browser. Errors that came from the server (they carry a `digest`)
 * were already reported there; the same error object is only sent once, and a page sends at most
 * MAX_BROWSER_EVENTS. Never throws.
 */
export function reportClientError(error: unknown): void {
  if (!config) return;
  if (typeof error === "object" && error !== null) {
    if (seen.has(error)) return;
    seen.add(error);
    if ("digest" in error && error.digest) return;
  }
  if (sent >= MAX_BROWSER_EVENTS) return;
  sent += 1;
  load(config)
    .then((loaded) => loaded.capture(error))
    .catch(() => undefined);
}

export function ErrorReporter({ dsn, environment, release }: BrowserSentryConfig) {
  useEffect(() => {
    config = { dsn, environment, release };
    const onError = (event: ErrorEvent) => reportClientError(event.error ?? event.message);
    const onRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [dsn, environment, release]);
  return null;
}
