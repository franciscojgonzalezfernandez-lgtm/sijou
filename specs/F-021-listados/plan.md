# F-021 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Propuesto (29-11-2026), pendiente de aprobar D-1…D-5 |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-021-listados` |

## Resumen técnico
Las páginas mínimas de F-012 y F-020 (categoría, colección, Todos los productos, Destacados) pasan a ser **listados reales**: rejilla de tarjetas de producto con foto, nombre, precio y etiqueta de stock, paginación de 24 en 24 con enlaces reales, y la categoría con los productos de todas sus subcategorías.

Siguiendo la constitución IX (servidor primero), **todo se renderiza en el servidor y no se añade ningún componente de cliente**: la rejilla, la tarjeta y la paginación son HTML y CSS. Cada página de listado es estática, con caché por etiqueta (`catalog` y una etiqueta nueva `stock`), y se prerenderiza entera, metadatos incluidos. Por eso la paginación va en la ruta (`/es/rostro/pagina/2`) y no en un parámetro `?page=` (ver D-2).

La lógica (qué precio se muestra, qué etiqueta lleva la tarjeta, qué productos entran en una categoría, cómo se pagina) son funciones puras en `src/domain/catalog/listing.ts`, al 100 % de ramas.

## Modelo de datos
- **`products.publishedAt`** (fecha, solo lectura, en la barra lateral, "Publicado el"): se rellena sola la primera vez que el producto pasa a `published` y no cambia si se despublica y se vuelve a publicar. Es la fecha de "novedades primero" (CA-5, ver D-1). Índice en la columna.
- Migración `…_listings`: añade `published_at`; a los productos ya publicados les pone su `created_at`.
- Validación de slugs: las palabras de paginación (`pagina`, `page`, `seite`) quedan reservadas como slug de categoría y de producto en su idioma, igual que los segmentos fijos de F-012 (`reservedSegments`).
- Ningún cambio en stock ni en dinero: solo se **leen** los lotes.

## Contenido de un listado
- **Categoría (CA-3):** los productos publicados de la categoría y de todas sus subcategorías **visibles** en ese idioma (una subcategoría oculta se lleva su rama, como en el menú), sin repetir los que están en varias. Orden: `publishedAt` descendente, después nombre (CA-5).
- **Colección (CA-5):** sus productos publicados en el orden manual de la colección.
- **Todos los productos (CA-5b):** todos los publicados, novedades primero.
- **Destacados (CA-5b):** la colección elegida en Configuración (F-020 D-1), en su orden manual.
- **Ofertas (CA-5b):** sigue como en F-020 ("Ahora no hay ofertas") hasta F-014, que es quien marca las unidades en oferta. La tarjeta ya acepta la fecha de caducidad para entonces (ver D-5).
- Un producto sin ninguna variante activa no sale en los listados (no se puede comprar ni reservar).

## Tarjeta de producto (CA-4)
Una tarjeta por producto, como `<li>` de una lista (`<ul>` con nombre accesible), con un único enlace a la ficha que envuelve el nombre (el resto de la tarjeta se hace clicable con CSS, sin anidar enlaces).

- **Foto principal** (la primera de la galería, F-011), cuadrada, con los tamaños WebP que ya genera Payload (`srcset` + `sizes` según la columna). `loading="lazy"` salvo las de la primera fila; si la página no tiene banner, la primera foto lleva `fetchpriority="high"` (LCP). Sin foto: un recuadro neutro, sin texto alternativo inventado.
- **Nombre** (`h3`, enlace a la ficha).
- **Precio (`cardPrice`, ver D-4):** el precio más bajo de las variantes activas. Si las variantes tienen precios distintos, "Desde 24,90 CHF". Si esa variante tiene precio de referencia "antes" (F-011), se muestra tachado con texto accesible ("antes 29,90 CHF, ahora 24,90 CHF"). F-017 sustituye ese precio por el de la promoción en la misma función.
- **Precio por unidad** (L-05, PAngV): "2,49 CHF / 100 ml" de esa misma variante, si tiene cantidad neta (ver D-4).
- **Etiqueta de stock (`stockBadge`, ver D-3):** "Agotado" si no queda nada disponible; "Solo quedan X" si quedan entre 1 y 5; nada si hay más. "Se puede reservar" llega con F-060: la función ya recibe si el producto se puede reservar, y hasta entonces siempre es que no. La etiqueta es texto (no solo color) y forma parte del nombre accesible de la tarjeta a través del contenido.

Rejilla: 2 columnas en móvil, 3 desde 768 px y 4 desde 1024 px, con CSS grid y los tokens de F-004.

## Página de listado (CA-2, CA-7)
Orden: breadcrumbs (solo categorías), título, banner si lo hay, texto descriptivo, enlaces a las subcategorías (solo categorías), rejilla y paginación. Sustituye a `TaxonomyPage` (F-012), que se queda como `ListingPage` con la rejilla.

- **Categoría vacía (CA-7):** mensaje "Todavía no hay productos en esta categoría", enlaces a sus subcategorías (si las hay), a la categoría padre o al inicio, y a Todos los productos; `robots: noindex`. Lo mismo en una colección vacía.
- Una categoría oculta o inexistente sigue devolviendo 404 (F-012 y el filtro del proxy de F-020).

## Paginación (CA-6, ver D-2)
- 24 productos por página. La página 1 es la URL base; la 2 en adelante añade el segmento traducido: `/es/rostro/pagina/2`, `/en/face/page/2`, `/de/gesicht/seite/2`. Igual en colecciones (`/es/colecciones/navidad/pagina/2`), Todos los productos (`/es/productos/pagina/2`) y Destacados.
- Navegación `nav` "Paginación" con enlaces reales: anterior, números (con `aria-current="page"` en la actual) y siguiente. Sin JavaScript.
- Cada página tiene su propio canonical y sus `hreflang` a la misma página en los otros idiomas; el título añade "– Página 2".
- `/pagina/1` y las páginas fuera de rango responden 404 (no duplican la página base).
- `generateStaticParams` prerenderiza todas las páginas de cada listado en el build; las que aparecen después se generan en el primer acceso y quedan en caché.

## Caché y revalidación (CA-8, ver D-3)
- Los listados se leen con `"use cache"` y las etiquetas `catalog` (producto, variante, categoría, colección, foto: ya la expiran sus hooks, F-012) y **`stock`** (nueva).
- `src/lib/stock.ts` expira `stock` después de cada transacción que cambia unidades (`receiveLot`, `adjustLot`, `consume`). Así "Agotado" y "Solo quedan X" se actualizan en el siguiente acceso tras una venta o una entrada de stock.
- Un lote caduca a medianoche sin que nadie escriba nada. Por eso los listados viven como mucho una hora (`cacheLife("hours")`): una unidad caducada puede seguir contando hasta una hora. No se puede vender igualmente, porque el carrito y el checkout recalculan el stock en el servidor (constitución IV). F-014 añade el cron de medianoche, que expirará `stock` en el momento.
- Ninguna consulta de datos en el navegador (constitución IX).

## Rutas y datos
- `src/i18n/routing.ts`: rutas nuevas `"/products/page/[page]"`, `"/featured/page/[page]"`, `"/collections/[slug]/page/[page]"` (es `pagina`, de `seite`). Las categorías siguen en `"/[...path]"`: el último par `pagina/N` se reconoce dentro de la ruta.
- `src/proxy.ts` (filtro de 404 de F-020): quita el par `pagina/N` antes de comprobar si la ruta es una categoría.
- `src/lib/listing.ts` (nuevo, solo servidor): `getCategoryListing(locale, path, page)`, `getCollectionListing(locale, slug, page)`, `getAllProductsListing(locale, page)` y `getFeaturedListing(locale, page)`. Cada una hace, como mucho, una consulta de productos (paginada en Postgres con `limit` y `page` de Payload), una de variantes activas de esos productos y una de lotes (`lotsByVariant`, F-013). Sustituyen a `getAllProducts` y `getFeaturedProducts` de F-020 y a la lista de productos de `getCategoryByPath` y `getVisibleCollection`.
- `src/domain/catalog/listing.ts` (puro): `cardPrice(variants)`, `stockBadge(available, reservable)`, `categoryScope(tree, id, locale)` (ids de la categoría y sus descendientes visibles), `pageCount(total)`, `parsePage(segments)` y `PAGE_SIZE = 24`.
- Mensajes nuevos en `messages/{es,en,de}.json`: `Listing` (desde, antes/ahora, por 100 ml/g, Agotado, Solo quedan X con plural ICU, sin foto, vacío y sus enlaces) y `Pagination` (paginación, anterior, siguiente, página N, "– Página N").

## Componentes de interfaz
Todos Server Components; **ninguno de cliente** (constitución IX):
- `ProductCard`, `ProductGrid`, `Pagination`, `ListingPage` en `src/components/listing/`.
- `Price` (precio, "desde", tachado y precio por unidad) en `src/components/ui/`, para reutilizarlo en la ficha (F-022) y el carrito (F-030).

## Pruebas
- **Unitarias (100 % en `src/domain/catalog/listing.ts`):**
  - `cardPrice`: una variante, varias con el mismo precio (sin "desde"), varias con precios distintos ("desde" el mínimo), precio de referencia en la más barata, cantidad neta para el precio por unidad, ninguna variante activa.
  - `stockBadge`: 0 → Agotado; 1 y 5 → Solo quedan X; 6 → nada; reservable con 0 → Se puede reservar.
  - `categoryScope`: padre con hija y nieta, rama oculta, subcategoría sin traducción.
  - `parsePage`/`pageCount`: sin página, `pagina/2`, `pagina/1` y `pagina/0` inválidas, texto no numérico, fuera de rango, total 0.
  - `publishedAt`: se pone en la primera publicación y no cambia en la segunda.
- **Integración:** `stock` se expira tras `receiveLot`, `adjustLot` y `consume`.
- **E2E (`e2e/listing.spec.ts`, móvil y escritorio, axe en cada página):**
  - CA-1/CA-3: la categoría padre muestra el producto de una subcategoría; ruta traducida en los 3 idiomas.
  - CA-2: breadcrumbs, título, banner, texto, enlaces a subcategorías y rejilla.
  - CA-4: tarjeta con "Desde", precio tachado, precio por unidad, "Agotado" (variante sin lotes) y "Solo quedan 3" (lote de 3).
  - CA-5: novedades primero en la categoría y en Todos los productos; orden manual en una colección.
  - CA-6: con 25 productos, la página 1 tiene 24, enlace a la 2, la 2 tiene 1, canonical propio; `/pagina/1` y `/pagina/3` → 404.
  - CA-7: categoría vacía con mensaje, enlaces y `noindex`.
  - CA-8: registrar un lote desde el panel y la etiqueta "Agotado" desaparece en la siguiente carga.
- **Lighthouse:** categoría, colección, Todos los productos y una página 2, en los 3 idiomas, con productos de ejemplo con foto.

## Dependencias nuevas
Ninguna. JavaScript que se añade al navegador: 0 kB.

## Comprobación de la constitución
- [x] **I. Lighthouse ≥ 90 × 4:** listados en Lighthouse CI en los 3 idiomas; fotos con `srcset` y tamaños fijos (sin CLS); la foto LCP con prioridad; 0 kB de JavaScript nuevo, por debajo de los 200 kB.
- [x] **II. Accesibilidad AA:** lista de tarjetas con un solo enlace cada una, precios tachados con texto, etiquetas de stock en texto, `nav` de paginación con `aria-current`, axe en cada página.
- [x] **III. SEO e i18n:** HTML completo prerenderizado; paginación indexable con enlaces reales y canonical por página; `noindex` en listados vacíos; textos en mensajes o en la base de datos.
- [x] **IV. Integridad del dominio:** solo lee el stock; los precios mostrados no se usan para cobrar (el carrito recalcula en el servidor).
- [x] **V. Pruebas:** unitarias al 100 % del dominio de listados, integración de la etiqueta `stock`, E2E de CA-1…CA-8 en móvil y escritorio.
- [x] **VI. Seguridad y privacidad:** sin datos personales; sin terceros.
- [x] **VII. Simplicidad:** sin filtros ni orden (F-105); paginación en Postgres; cuatro funciones de lectura con la misma forma.
- [x] **IX. Servidor primero:** ningún componente de cliente ni consulta desde el navegador.

## Dudas
- **D-1 (propuesta: fecha `publishedAt` de la primera publicación):** "novedades primero" ordena por la fecha en que el producto se publicó por primera vez, que se guarda sola. Alternativa: la fecha de creación (`createdAt`), sin campo nuevo, pero un producto preparado en borrador durante semanas saldría como antiguo.
- **D-2 (propuesta: página en la ruta, `/es/rostro/pagina/2`):** la página entera se prerenderiza, metadatos incluidos, y las URLs se traducen. Obliga a reservar `pagina`/`page`/`seite` como slug. Alternativa: `?page=2`, sin reservar nada, pero leer `searchParams` hace la página dinámica: la rejilla y los metadatos (título, canonical) se enviarían por streaming en cada visita.
- **D-3 (propuesta: etiqueta por producto con la suma de sus variantes, y caché de una hora + etiqueta `stock`):** "Agotado" cuando ninguna variante activa tiene unidades; "Solo quedan X" con la suma de todas. El detalle por variante es de la ficha (F-022). Alternativa al cálculo: mostrar la etiqueta de la variante más barata. Alternativa a la caché: el componente dinámico de stock de ADR-11, que consulta la base de datos en cada visita y se envía por streaming.
- **D-4 (propuesta: precio de la variante más barata, con su precio "antes" y su precio por unidad):** el precio por unidad no está en CA-4, pero la PAngV (L-05) lo exige en Alemania junto a cada precio, también en los listados. Se añade a CA-4 al aprobar el plan. Alternativa: dejarlo solo en la ficha (F-022), con riesgo legal en la tienda en alemán.
- **D-5 (propuesta: Ofertas se completa en F-014):** sin F-014 no hay unidades en oferta. F-021 deja la tarjeta lista para mostrar la fecha de caducidad y la página con su mensaje de vacío; F-014 rellena el listado y prueba esa parte de CA-5b. Alternativa: hacer ahora una consulta provisional de lotes próximos a caducar, que F-014 tendría que rehacer con su regla.

## Riesgos y alternativas
| Riesgo | Mitigación |
|---|---|
| Cada venta expira `stock` y vuelve a generar todos los listados | Son pocos (decenas de categorías) y se generan en el siguiente acceso, no todos a la vez. Si pesa, la etiqueta pasa a ser por producto (`stock:{id}`) |
| Una unidad caducada cuenta hasta una hora | Solo afecta a la etiqueta; el carrito y el checkout recalculan. F-014 expira `stock` a medianoche |
| Una categoría con slug `pagina` ya existe | La migración comprueba que no hay ninguno (hoy no hay datos reales); la validación lo impide desde entonces |
| Primer acceso a una página fuera de rango sin caché responde 200 | Se prerenderizan todas las páginas válidas; una fuera de rango no la enlaza nadie, lleva `noindex` y desde el segundo acceso es 404 |
| Muchas fotos por página bajan el rendimiento | Solo la primera fila sin `lazy`; tamaños WebP de Payload según la columna; se mide en Lighthouse con 24 productos con foto |
