import { draftMode } from "next/headers";

import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

/** F-024 CA-4: leaves the preview (a POST, from the notice's form) and shows the live page. */
export async function POST(request: Request): Promise<Response> {
  const form = await request.formData();
  const asked = form.get("locale");
  const locale = isLocale(asked) ? asked : defaultLocale;
  (await draftMode()).disable();
  return new Response(null, {
    status: 303,
    headers: { Location: getPathname({ locale, href: "/" }), "Cache-Control": "no-store" },
  });
}
