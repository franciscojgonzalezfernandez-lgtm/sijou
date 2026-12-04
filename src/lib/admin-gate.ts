/**
 * Admin panel pages that Payload serves without a session (its `isPublicAdminRoute`), relative to
 * `/admin`. `logout` also covers `logout-inactivity`.
 */
const PUBLIC_PREFIXES = [
  "/login",
  "/logout",
  "/forgot",
  "/reset",
  "/create-first-user",
  "/unauthorized",
];

/** Payload's session cookie (`cookiePrefix` is the default, `payload`). */
export const SESSION_COOKIE = "payload-token";

/**
 * Where a visit to an admin page without a session cookie goes: the login page, with a real 307,
 * before anything renders. Without this, Payload answers 200, streams the redirect inside the page
 * and the browser shows a blank panel until the JavaScript loads and follows it. `null` when the
 * request goes on to Payload as it is: a public page, a client-side navigation (`rsc`), or a
 * request with a cookie (Payload still checks that the session is valid).
 */
export function adminLoginRedirect(request: {
  method: string;
  pathname: string;
  search: string;
  hasSessionCookie: boolean;
  isRsc: boolean;
}): string | null {
  const { method, pathname, search, hasSessionCookie, isRsc } = request;
  if (hasSessionCookie || isRsc || (method !== "GET" && method !== "HEAD")) return null;
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) return null;
  const route = pathname.slice("/admin".length);
  if (PUBLIC_PREFIXES.some((prefix) => route.startsWith(prefix))) return null;
  // Email verification links: /admin/{collection}/verify/{token}.
  if (/^\/[^/]+\/verify\/[^/]+\/?$/.test(route)) return null;
  // The dashboard is the login page's default destination, so it needs no `redirect`.
  if (route === "" || route === "/") return "/admin/login";
  return `/admin/login?redirect=${encodeURIComponent(pathname + search)}`;
}
