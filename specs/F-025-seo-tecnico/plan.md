# F-025 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (04-12-2026, con D-1…D-8) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-025-seo-tecnico` |

## Resumen técnico
Ya hay una base: `buildAlternates()` pone canonical y `hreflang` en todas las páginas, la paginación tiene su propia canonical, las categorías y colecciones tienen campos SEO, y la búsqueda, el carrito, la cuenta y las categorías vacías llevan `noindex`. F-025 completa lo que falta con **funciones puras de dominio** (`src/domain/seo/`) que se prueban al 100 % y unas pocas piezas de servidor:

1. Títulos y descripciones automáticos con límites (CA-1) y campos SEO también en el producto.
2. `hreflang` solo hacia los idiomas en que la página existe (CA-3).
3. Sitemaps por idioma con índice (CA-4) y un `robots.txt` completo (CA-5).
4. JSON-LD de producto, migas, organización y sitio (CA-6).
5. Imagen Open Graph de 1200×630 por producto (CA-7).
6. Redirecciones 301 al cambiar un slug, siempre de un solo salto (CA-8).
7. `noindex` en todo el entorno de preview (CA-9).

## Decisiones

### D-1. Artículos, páginas y preguntas frecuentes: con su feature
El blog (F-051) y las páginas del CMS (F-050) aún no existen. F-025 deja hechas y probadas las funciones (`metaTitle`, `metaDescription`, sitemap, JSON-LD) y **F-050 y F-051 las aplican** a sus plantillas: `Article`, `FAQPage`, sus URLs en el sitemap y sus redirecciones de slug. Se añade una nota en sus specs, como se hizo con F-016 (D-1).

### D-2. Formato del título y de la descripción (CA-1)
- **Título:** `«{nombre} · Sijôu»`, como máximo 60 caracteres. Si no cabe, el nombre se corta en una palabra completa y lleva «…». El título escrito a mano en el panel se usa tal cual (el panel avisa del límite en la ayuda del campo).
- **Descripción:** la escrita a mano o, si no hay, la descripción corta (producto) o el primer párrafo del texto (categoría y colección), como máximo 155 caracteres, cortada en una palabra completa con «…».
- **Producto:** gana un grupo **SEO** (título y descripción, por idioma) igual que categorías y colecciones. Migración `add_product_seo`: dos columnas en `products_locales`.
- Las páginas fijas (inicio, todos los productos, destacados, ofertas) usan sus textos de next-intl con el mismo formato.

### D-3. Sitemaps como route handlers propios (CA-4)
`generateSitemaps` de Next.js no crea un índice. Se escriben dos rutas que devuelven XML hecho por una función pura:
- `/sitemap.xml`: índice con un sitemap por idioma.
- `/sitemaps/{es|en|de}.xml`: inicio, todos los productos, destacados y ofertas (solo si tienen productos), las categorías y colecciones visibles y no vacías (solo la página 1) y los productos de la tienda (`shopProductWhere` con al menos una variante activa). Cada URL lleva sus alternativas `xhtml:link` (`hreflang`) y un `lastmod` real (`updatedAt` del documento; para listados, el más reciente de sus productos).
- Cacheado con la etiqueta `catalog`. Fuera del proxy (la ruta lleva punto).

### D-4. `robots.txt` y entorno de preview (CA-5, CA-9)
- **Producción:** permite todo salvo `/admin`, `/api` y las rutas traducidas de cuenta, carrito y búsqueda en los 3 idiomas (`/es/cuenta`, `/en/account`, `/de/konto`…); enlaza `Sitemap: {sitio}/sitemap.xml`. El checkout (F-032) añade su ruta a la misma lista, que sale de `routing.ts`.
- **Cualquier entorno que no sea producción** (`VERCEL_ENV !== "production"`, o sin Vercel): `Disallow: /` y cabecera `X-Robots-Tag: noindex, nofollow` en todas las respuestas (en `next.config.ts`).
- **Añadido el 04-12-2026 (dominio aún sin comprar, N-01):** el sitio solo es indexable si además la variable **`SITE_INDEXABLE=on`** está activa. Hasta el lanzamiento, producción (`sijou-nu.vercel.app`) también lleva `Disallow: /` y `noindex`, para que Google no indexe una URL provisional que luego sería contenido duplicado del dominio definitivo. F-072 la activa al publicar con el dominio. Todas las URLs absolutas (canonical, sitemap, `robots.txt`, Open Graph) salen de `NEXT_PUBLIC_SITE_URL`: cambiar de dominio es cambiar esa variable y redirigir el antiguo con 301.

### D-5. JSON-LD (CA-6)
Un componente de servidor `<JsonLd>` pinta `<script type="application/ld+json">` con el `<` escapado. Los objetos los construyen funciones puras:
- **Ficha:** `Product` (nombre, descripción, fotos, marca Sijôu) con una `Offer` por variante activa: `sku`, precio en CHF con promoción, `availability` `InStock` u `OutOfStock`, URL con `?v=` y `priceValidUntil` = fin de la promoción que se aplica. **`BackOrder`** se usará cuando exista la reserva (F-060): hoy ningún producto se puede reservar, así que sale `OutOfStock`. F-060 lo conecta (nota en su spec). `promotedPrice()` devuelve también el `endsAt` de la promoción.
- **Ficha y categoría:** `BreadcrumbList`.
- **Inicio:** `Organization` (nombre, logo, URL) y `WebSite` con `SearchAction` hacia `/{idioma}/buscar?q={search_term_string}`.
- Las pruebas E2E validan la forma contra un esquema mínimo (tipos y campos obligatorios de Google); la validación en Rich Results Test se hace a mano en producción tras el despliegue.

### D-6. Imagen Open Graph: un tamaño más en Payload (CA-7)
Payload ya genera los tamaños de cada foto al subirla (F-010 D-2, sin optimización de imágenes de Vercel). Se añade el tamaño **`og`: 1200×630, recorte centrado, JPEG** (WebP no lo leen todas las redes). La ficha usa el `og` de su foto principal en `openGraph.images` y `twitter` (`summary_large_image`). **Sin funciones nuevas ni coste por petición.**
- Las fotos subidas antes no tienen ese tamaño: se usa el mayor tamaño WebP que tengan y un script `pnpm media:og` (idempotente) genera el que falta. En producción solo hay fotos de demo, que `pnpm demo` vuelve a crear.
- El resto de páginas usan una imagen de marca estática 1200×630 (`/opengraph-image`, generada una vez en el build con `next/og`, sin coste en ejecución).

### D-7. Redirecciones de slug de un solo salto (CA-8)
- Colección oculta **`slug-history`**: tipo (`product`, `category`, `collection`), idioma, slug antiguo e id del documento. Un hook `afterChange` guarda el slug anterior cuando cambia en un idioma. Índice único (tipo, idioma, slug).
- El proxy, cuando un slug **no** existe (ya lo consulta para el 404/301 de F-022 D-4 y F-020 D-5), busca en el historial y responde **301 a la URL actual del documento**. Como se apunta al documento y no a otro slug, **nunca hay cadenas**: tras varios cambios, todas las URLs antiguas llevan en un salto a la actual. Solo si el documento sigue visible; si no, 404 como hoy.
- **Categorías:** la ruta tiene un slug por nivel; al resolverla, cada segmento que no existe se busca en el historial de ese nivel. Cambiar el slug de una categoría redirige también las URLs de sus subcategorías y productos que la contienen en la ruta.
- **Colecciones:** se añade al proxy una comprobación de un slug, igual que la del producto (una fila, caché de pocos segundos).
- Un slug antiguo que vuelve a usar otro documento gana siempre el documento vivo.

### D-8. `hreflang` solo hacia idiomas existentes (CA-3)
`buildAlternates()` acepta rutas parciales: omite los idiomas sin página y `x-default` apunta al inglés solo si existe (si no, a la primera que exista). Los productos publicados existen en los 3 idiomas (F-010); las categorías y colecciones pueden no tenerlo.

## Modelo de datos
- `products_locales`: `seo_title`, `seo_description` (migración `add_product_seo`).
- Nueva colección oculta `slug-history` (migración `add_slug_history`).
- Media: tamaño `og` (sin migración de esquema: Payload guarda los tamaños en columnas `sizes_*`; la migración añade las del nuevo tamaño).

## Rutas y contratos
- `GET /sitemap.xml`, `GET /sitemaps/{locale}.xml` (XML, `Cache-Control` público de 1 h).
- `robots.ts` (producción / resto).
- `src/app/opengraph-image.tsx` (estática).
- Proxy: redirecciones de slug de producto, categoría y colección.

## Componentes de interfaz
- `src/components/seo/json-ld.tsx` (servidor, sin JS en el cliente).
- Panel: grupo SEO en el producto (en español, con la ayuda del límite de caracteres).

## Dependencias nuevas
Ninguna (`next/og` viene con Next.js).

## Comprobación de la constitución
- [x] **I. Lighthouse:** sin JS nuevo en el cliente; el JSON-LD es HTML. SEO ≥ 90 ya es puerta de CI en todas las plantillas y los 3 idiomas (CA-10).
- [x] **II. Accesibilidad:** no cambia la interfaz pública; los campos del panel llevan etiqueta.
- [x] **III. SEO e i18n:** es el objetivo de la feature; los textos fijos salen de next-intl.
- [x] **IV. Integridad del dominio:** solo lectura del catálogo; el precio del JSON-LD sale del mismo cálculo de servidor que la ficha.
- [x] **V. Pruebas:** unitarias al 100 % de ramas en `src/domain/seo`; integración del historial de slugs y del sitemap; E2E de cada CA.
- [x] **VI. Seguridad:** el JSON-LD escapa `<`; el historial de slugs no guarda datos personales; los previews quedan fuera de los buscadores.
- [x] **VII. Simplicidad:** sin dependencias; redirecciones al documento (sin cadenas que acortar).
- [x] **IX. Servidor primero:** todo en el servidor.

## Pruebas
- **Unitarias** (`src/domain/seo/*.test.ts`): cortes de título y descripción (límites exactos, palabra larga, sin texto), `hreflang` parcial, XML del sitemap (escape de `&`, alternativas), `robots` por entorno, JSON-LD (disponibilidad, `priceValidUntil`, varias variantes, escape).
- **Integración:** cambiar un slug dos veces en un idioma → el historial apunta al documento; el sitemap de `de` solo trae lo publicado e indexable.
- **E2E** (`e2e/seo.spec.ts`): CA-1 título y descripción de una ficha (automáticos y escritos a mano); CA-2 canonical sin `?v=` y en la página 2; CA-3 `hreflang` de una categoría sin alemán; CA-4 índice y sitemap de `/de`; CA-5 `robots.txt`; CA-6 JSON-LD de ficha (con promoción y agotado), migas e inicio; CA-7 `og:image` de 1200×630; CA-8 301 de un solo salto tras dos cambios de slug de producto y uno de categoría; CA-9 `noindex` en búsqueda y la cabecera fuera de producción.

## Riesgos y alternativas
- **Fotos antiguas sin tamaño `og`:** cubierto con el tamaño mayor y el script (D-6).
- **Proxy:** las búsquedas en el historial solo se hacen cuando el slug no existe (camino del 404), con la misma caché corta que las de F-022; el camino normal no hace consultas nuevas.
- **Alternativa descartada para CA-7:** imagen generada por petición con `next/og` (gasta funciones y cuota de Vercel). **Para CA-8:** guardar «URL antigua → URL nueva» (obliga a reescribir cadenas y a recalcular las rutas de las subcategorías).

## Notas de la implementación
- **Títulos:** `pageTitle()` (`src/lib/seo.ts`) construye «{nombre} · Sijôu» con la marca de los mensajes (`Metadata.brand`). En las páginas 2… de un listado el número de página va dentro del límite de 60 caracteres (se corta el nombre, no el número) y no se usa el título del panel tal cual. Las categorías y colecciones ya tenían `seo.title`/`seo.description` (F-012): `seoTitle` es ahora solo el título escrito en el panel.
- **JSON-LD:** componente `src/components/seo/json-ld.tsx`. La URL de cada `Offer` lleva `?v={sku}`, el mismo parámetro que usa el selector de variantes (F-022); el canonical de la ficha no lo lleva. `PromotedPrice.promotion` incluye ahora `endsAt` para `priceValidUntil`. El logo de `Organization` es `/apple-icon` (PNG 180×180).
- **Sitemaps:** `sitemapPages()` (`src/lib/sitemap.ts`) lee productos, categorías y colecciones con `locale: "all"` y reutiliza los listados cacheados para saber si una categoría o colección tiene productos. `lastmod` es el `updatedAt` del documento; el inicio y «Destacados» no lo llevan. La caché dura como mucho una hora, por las fechas de visibilidad de las colecciones.
- **Indexación:** `isIndexable()` lee `VERCEL_ENV` y `SITE_INDEXABLE` **en el build** (cabeceras de `next.config.ts` y `robots.txt` estático). Activar `SITE_INDEXABLE=on` en el lanzamiento (F-072) requiere un nuevo despliegue.
- **Redirecciones (D-7):** `src/lib/slug-gate.ts` consulta `slug_history` solo en el camino del 404, con la misma caché corta de 5 s. `resolveCategoryPath()` acepta el historial y resuelve cada nivel por su slug actual o por uno antiguo de una categoría que siga en ese nivel. La redirección conserva la consulta (`?v=`) y la página del listado. Un slug recuperado deja de redirigir (vuelve a ser el actual). Al borrar un documento se borra su historial (`afterDelete`).
- **Colecciones:** nueva puerta en el proxy: un slug que no es de ninguna colección ni está en el historial responde un 404 real.
- **Checkout:** aún no existe; F-032 lleva la nota de añadirlo a `robots.txt`.
