import config from "@payload-config";
import { draftMode } from "next/headers";
import { getPayload } from "payload";

import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

/**
 * F-024 CA-4: the admin's «Vista previa». Only for a signed-in admin: switches on Next's draft
 * mode (the home page then reads the latest draft, uncached) and opens the home page in the
 * requested language. The address it redirects to is built here, never taken from the request.
 */
export async function GET(request: Request): Promise<Response> {
  const payload = await getPayload({ config });
  const { user } = await payload.auth({ headers: request.headers });
  if (!user) return new Response("Inicia sesión en el panel para ver la vista previa.", { status: 401 });

  const asked = new URL(request.url).searchParams.get("locale");
  const locale = isLocale(asked) ? asked : defaultLocale;
  (await draftMode()).enable();
  return new Response(null, {
    status: 307,
    headers: { Location: getPathname({ locale, href: "/" }), "Cache-Control": "no-store" },
  });
}
