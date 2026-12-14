/**
 * Whether the visitor opened an admin page from another site: a link in an email, a chat or a
 * search result. Payload ignores the session cookie when `Sec-Fetch-Site` is `cross-site`, its
 * defence against forged requests. On a page visit that only breaks the panel: the page renders as
 * signed out and redirects to the login, whose own (same-origin) request is signed in and redirects
 * back, forever, on a blank screen.
 *
 * Only top-level page loads qualify. Opening a page changes nothing, the other site cannot read it,
 * and the browser already sends the cookie with it (`SameSite=Lax`). Frames, scripts, writes and
 * the API keep Payload's check.
 */
export function isOutsideAdminVisit(request: {
  method: string;
  pathname: string;
  headers: Pick<Headers, "get">;
}): boolean {
  const { method, pathname, headers } = request;
  return (
    method === "GET" &&
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    headers.get("sec-fetch-site") === "cross-site" &&
    headers.get("sec-fetch-mode") === "navigate" &&
    headers.get("sec-fetch-dest") === "document"
  );
}
