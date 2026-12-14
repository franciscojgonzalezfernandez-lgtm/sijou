/**
 * F-005: which observability tools run, and with which labels, from the environment variables.
 * Pure, so the rules are unit-tested; the SDKs read the result.
 */

type Source = Record<string, string | undefined>;

export interface SentryLabels {
  /** CA-1: production, preview, ci or local. */
  environment: string;
  /** CA-1: the deployed commit, or "local". */
  release: string;
}

export function sentryLabels(source: Source): SentryLabels {
  // Outside Vercel never "production", even under `next start`: a local run must not be mistaken
  // for the shop's.
  const environment = source.VERCEL_ENV ?? (source.CI === "true" ? "ci" : "local");
  return { environment, release: source.VERCEL_GIT_COMMIT_SHA ?? "local" };
}

/**
 * D-4: the observability test routes exist only with OBSERVABILITY_TEST=on (CI and local E2E),
 * and never in production, whatever the variable says.
 */
export function observabilityTestEnabled(source: Source): boolean {
  return source.OBSERVABILITY_TEST === "on" && source.VERCEL_ENV !== "production";
}

export interface AnalyticsConfig {
  webAnalytics: boolean;
  speedInsights: boolean;
}

/**
 * CA-4: Vercel Web Analytics and Speed Insights only in production. Each also needs its switch
 * (VERCEL_WEB_ANALYTICS / VERCEL_SPEED_INSIGHTS = "on"), set once the tool is enabled in the
 * Vercel project: before that its script answers 404, a console error that costs Lighthouse
 * Best Practices points.
 */
export function analyticsConfig(source: Source): AnalyticsConfig {
  const production = source.VERCEL_ENV === "production";
  return {
    webAnalytics: production && source.VERCEL_WEB_ANALYTICS === "on",
    speedInsights: production && source.VERCEL_SPEED_INSIGHTS === "on",
  };
}

/** Browser events allowed per page load: a render loop must not burn the monthly quota. */
export const MAX_BROWSER_EVENTS = 5;

/** CA-1: the route an event belongs to, from the Next.js context or the transaction name. */
export function routeOf(event: {
  transaction?: string;
  contexts?: Record<string, unknown>;
}): string | undefined {
  const nextjs = event.contexts?.nextjs as { router_path?: unknown } | undefined;
  if (typeof nextjs?.router_path === "string") return nextjs.router_path;
  return event.transaction?.replace(/^[A-Z]+ /, "");
}

/**
 * `beforeSend` for both SDKs: tags the event with its route (CA-1) and removes personal data
 * (CA-2). A route already set by the caller (the browser sets the page path) wins.
 */
export function prepareEvent<
  T extends { transaction?: string; contexts?: Record<string, unknown>; tags?: object },
>(event: T, scrub: (event: T) => T): T {
  const tags = (event.tags ?? {}) as Record<string, unknown>;
  const route = tags.route ?? routeOf(event);
  return scrub(route === undefined ? event : { ...event, tags: { ...tags, route } });
}

/**
 * CA-2, first line of defence (`scrubEvent` is the second): what the Sentry SDK may collect at
 * all. Its defaults collect cookies, headers, bodies, query strings, user info, database query
 * data and local variables; everything personal is switched off here.
 */
export const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { allow: ["user-agent", "accept-language", "content-type", "referer"] },
    response: false,
  },
  httpBodies: [] as never[],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};
