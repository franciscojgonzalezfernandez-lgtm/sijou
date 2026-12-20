import { cookies } from "next/headers";

import { serverEnv } from "@/env";

/**
 * F-034 plan D-11: a cookie the page's script can read, saying «this browser has signed in». Not
 * a credential (the session cookie stays `HttpOnly`): it only spares anonymous visitors the
 * request for the wishlist's hearts. A stale one costs one 401 and is then cleared.
 */
export const ACCOUNT_HINT = "account_hint";

export async function setAccountHint(signedIn: boolean): Promise<void> {
  const jar = await cookies();
  if (!signedIn) {
    jar.delete({ name: ACCOUNT_HINT, path: "/" });
    return;
  }
  jar.set(ACCOUNT_HINT, "1", {
    path: "/",
    sameSite: "lax",
    secure: serverEnv().NEXT_PUBLIC_SITE_URL.startsWith("https:"),
    httpOnly: false,
    maxAge: 60 * 60 * 24 * 30,
  });
}
