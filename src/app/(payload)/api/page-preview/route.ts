import config from "@payload-config";
import { draftMode } from "next/headers";
import { getPayload } from "payload";

import { defaultLocale, isLocale } from "@/i18n/locales";
import { getPathname } from "@/i18n/navigation";

/**
 * F-050 CA-6: the admin's «Vista previa» of a content page, like the home page's (F-024 CA-4).
 * Only for a signed-in admin. The address it redirects to is built here from the stored page.
 */
export async function GET(request: Request): Promise<Response> {
  const payload = await getPayload({ config });
  const { user } = await payload.auth({ headers: request.headers });
  if (!user) {
    return new Response("Inicia sesión en el panel para ver la vista previa.", { status: 401 });
  }

  const query = new URL(request.url).searchParams;
  const asked = query.get("locale");
  const locale = isLocale(asked) ? asked : defaultLocale;
  const id = Number(query.get("id"));
  const page = Number.isInteger(id)
    ? await payload.findByID({
        collection: "pages",
        id,
        locale,
        depth: 0,
        select: { slug: true },
        disableErrors: true,
      })
    : null;
  if (!page) return new Response("Esta página no existe.", { status: 404 });
  if (!page.slug) {
    return new Response("Guarda antes el título en este idioma para ver la vista previa.", {
      status: 409,
    });
  }
  (await draftMode()).enable();
  return new Response(null, {
    status: 307,
    headers: {
      Location: getPathname({
        locale,
        href: { pathname: "/pages/[slug]", params: { slug: page.slug } },
      }),
      "Cache-Control": "no-store",
    },
  });
}
