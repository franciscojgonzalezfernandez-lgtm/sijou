# F-025 — Tareas

Plan: [plan.md](./plan.md) (aprobado el 04-12-2026, con D-1…D-8; todo el entorno en `noindex` hasta el lanzamiento).

- [x] T1 Dominio `src/domain/seo/`: `meta.ts` (título ≤ 60 y descripción ≤ 155 cortados en palabra, título del panel, número de página que sobrevive al corte), `json-ld.ts` (Product/Offer, BreadcrumbList, Organization + WebSite, serialización segura), `sitemap.ts` (XML del índice y por idioma, `isIndexable`, reglas de robots), con pruebas al 100 % de ramas (CA-1, CA-4…CA-6, CA-9).
- [x] T2 `buildAlternates` solo enlaza los idiomas donde existe la página; x-default en inglés o el primero que exista (CA-3, D-8).
- [x] T3 Modelo: grupo `seo` (título y descripción por idioma) en productos; tamaño `og` 1200×630 JPEG en `media`; colección oculta `slug-history` con hooks `afterChange`/`afterDelete` en productos, categorías y colecciones; migración `20261203_231655_add_seo_og_slug_history` (CA-1, CA-7, CA-8).
- [x] T4 Metadatos de ficha, categorías, colecciones, listados fijos y ofertas con `pageTitle()` y `metaDescription()`; `Metadata.brand` en es, en y de (CA-1, CA-2).
- [x] T5 JSON-LD: `Product` + `Offer` por variante (precio con promoción y `priceValidUntil`) y `BreadcrumbList` en la ficha; `BreadcrumbList` en categorías; `Organization` + `WebSite` con buscador en el inicio (CA-6).
- [x] T6 Route handlers `/sitemap.xml` y `/sitemaps/{es,en,de}.xml` cacheados con `catalog`, con `lastmod` y alternativas `hreflang` (CA-4).
- [x] T7 `robots.ts` y cabecera `X-Robots-Tag` según `isIndexable` (`VERCEL_ENV=production` y `SITE_INDEXABLE=on`); rutas privadas traducidas bloqueadas (CA-5, CA-9).
- [x] T8 Open Graph y Twitter Card con el recorte `og` de la foto principal; imagen de marca `/opengraph-image`; script `pnpm media:og` para fotos antiguas (CA-7).
- [x] T9 Proxy: 301 de un salto desde slugs antiguos de productos, categorías (por nivel, con paginación) y colecciones; puerta de colecciones con 404 real (CA-8).
- [x] T10 Integración `src/lib/slug-history.integration.test.ts`; prueba de `resolveCategoryPath` con historial.
- [x] T11 E2E `e2e/seo.spec.ts` de CA-1…CA-9 con axe, en móvil y escritorio.
- [x] T12 Docs: spec, plan (notas de la implementación), BACKLOG, `.env.example` y nota en F-032 (checkout en `robots.txt`).
