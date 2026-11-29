# F-022 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (29-11-2026) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-022-ficha-producto` |

## Resumen técnico
La ficha mínima de F-010 (foto, nombre, precio, textos) pasa a ser la ficha completa: galería con miniaturas y zoom, selector de variantes, precio con "antes" y precio por unidad, stock de la variante elegida, cantidad, botón de compra y los apartados opcionales desplegables.

Siguiendo la constitución IX, **la página es HTML del servidor**, cacheada con las etiquetas `catalog` y `stock:{producto}` de F-021, y se prerenderiza entera. Solo hay **una isla de cliente pequeña, `VariantPicker`** (objetivo ≤ 4 kB), porque cambiar de variante sin recargar y actualizar la URL (CA-4) no se puede hacer con HTML y CSS nativos. Todo lo demás es nativo: la galería se desliza con `scroll-snap`, las miniaturas son enlaces a cada foto, el zoom es un `<dialog>` que se abre con los *Invoker Commands* (`commandfor`/`command="show-modal"`) y los apartados son `<details>`.

Las reglas (variante por defecto, variante a partir de los valores elegidos, estado del botón, fotos de cada variante) son funciones puras en `src/domain/products/product-page.ts`, al 100 % de ramas. El stock y el precio reutilizan `stockBadge`, `cardPrice` y `Price` de F-021, ahora por variante.

## Ruta y estados del producto (CA-1, casos límite)
- **URL:** se mantiene la de F-010 D-3, `/es/productos/{slug}`, `/en/products/{slug}`, `/de/produkte/{slug}` (ver D-1). CA-1 se actualiza al aprobar el plan.
- **Producto oculto o inexistente → 404 real**, también en el primer acceso, y **archivado → 301 a su categoría principal** (la primera de sus categorías visible en ese idioma; si no hay ninguna, a Todos los productos). Lo decide el proxy antes de renderizar, como las categorías de F-020 (ver D-4): un `src/lib/product-gate.ts` con la misma forma que `category-gate.ts` (una consulta pequeña, en memoria 60 s, se relee si no encuentra el slug) sabe qué slugs están publicados y adónde redirigir los archivados.

## Contenido de la ficha (CA-2, CA-3, CA-6)
Orden en el HTML: breadcrumbs (categoría principal), galería, y al lado (en escritorio) o debajo (en móvil): nombre (`h1`), descripción corta, **bloque de compra** (selector, precio, precio por unidad, stock, SKU, cantidad y botón), descripción larga y apartados.

- **Precio (CA-2):** el de la variante elegida con el componente `Price` de F-021: precio "antes" tachado con texto accesible ("antes X, ahora Y") y precio por 100 ml/100 g (L-05). El precio de las promociones llega con F-017, en la misma función (ver D-5).
- **Stock (CA-6):** "Solo quedan X" si a la variante elegida le quedan 5 o menos; "Agotado" si no le queda nada. Cada variante tiene su propio stock (F-021 D-3).
- **SKU** de la variante, en texto pequeño ("Ref. SEED-LAV-50").
- **Apartados opcionales (CA-3):** INCI, modo de uso, advertencias, alérgenos, PAO y certificaciones, cada uno en un `<details>` con su `<summary>` (accesible con teclado y lector sin JavaScript). Solo se pintan los que tienen texto. INCI y alérgenos van primero (HU-3).

## Selector de variantes (CA-4, HU-1, ver D-2)
- El servidor pinta un `<fieldset>` por atributo (Tamaño, Aroma, Color) con `<input type="radio">` nativos y sus etiquetas en el idioma de la página, ya marcada la **variante por defecto**: la primera variante activa con stock en el orden de los atributos; si ninguna tiene stock, la primera activa.
- Un producto sin atributos no lleva selector.
- `VariantPicker` recibe de props los datos de todas las variantes activas (id, SKU, valores, precio, "antes", cantidad neta, stock disponible y fotos asignadas). Al cambiar un valor:
  - busca la variante con esa combinación;
  - actualiza precio, precio por unidad, stock, SKU, el máximo de la cantidad y el botón;
  - muestra solo las fotos de esa variante;
  - cambia la URL a `?v={sku}` con `history.replaceState`, sin recargar ni añadir historial.
- Al cargar, si la URL trae `?v=` con un SKU que existe, la isla selecciona esa variante. Si no existe, se queda la variante por defecto (caso límite). La página es estática y el servidor no lee `?v=`: la variante de la URL se aplica al hidratar.
- **Variantes sin stock:** se pueden elegir y su valor lleva "(agotado)" en la etiqueta (CA-4). Una combinación que no existe como variante activa se desactiva (`disabled`).
- **El cambio se anuncia** en una región `aria-live="polite"` ("50 ml, Lavanda: 24,90 CHF, solo quedan 3").
- Sin JavaScript se ve la variante por defecto completa, con su botón.

## Galería (CA-7, CA-10, HU-2)
- Todas las fotos en una lista horizontal con `scroll-snap` (se desliza con el dedo en móvil). Cada foto tiene un `id`.
- **Miniaturas:** enlaces a `#foto-n`, con `aria-label` "Foto n de N" y la miniatura de Payload. Sin JavaScript.
- **Fotos por variante:** cada foto lleva en `data-variants` las variantes a las que está asignada (F-011 CA-5: sin asignar = todas). `VariantPicker` oculta (`hidden`) las que no son de la variante elegida, con la regla `imagesForVariant` de F-011.
- **Foto principal (CA-10):** `fetchpriority="high"`, sin `lazy`, con `srcset` y `sizes` de su columna. Es el LCP.
- **Zoom:** un botón "Ampliar foto n" abre un `<dialog>` con la foto en el tamaño más grande, con *Invoker Commands* (`<button commandfor="zoom-n" command="show-modal">`), sin JavaScript. La imagen del diálogo lleva `loading="lazy"`: no se descarga hasta que se abre. `<dialog>` guarda el foco dentro, Escape cierra y el foco vuelve al botón. Para los navegadores sin *Invoker Commands*, `VariantPicker` añade el mismo comportamiento (unas líneas: `showModal()` al hacer clic). Ver D-2.

## Botón de compra (CA-5, CA-8, ver D-3)
- `buttonState(variant, restockType)`:
  - con stock → **"Añadir al carrito"**;
  - sin stock en edición limitada → **"Agotado"**, desactivado;
  - sin stock en reponible → **"Agotado"**, desactivado, más el texto "Vuelve pronto". "Reservar" (F-060) y "Avísame" (F-063) llegan con esas features: la función ya distingue el caso.
- **Cantidad:** `<input type="number" min="1" max="{stock}">` con su `<label>`. El servidor la valida de nuevo (F-030).
- El botón envía un `<form>` a la Server Action `addToCart` (funciona sin JavaScript). **El carrito es F-030**, que depende de F-022: hasta entonces la acción valida la variante y la cantidad y responde "El carrito llega pronto" en una región viva. F-030 sustituye su interior, guarda la línea y llama a `notifyCartChange` (F-020) para actualizar el número. CA-8 se prueba entero en F-030.

## Packs (CA-9, ver D-5)
Los packs son F-015, que todavía no está. CA-9 pasa a F-015: su plan añade a esta ficha el bloque "Contiene" con enlaces a cada componente.

## Caché y datos
- `getProductPage(locale, slug)` en `src/lib/catalog.ts` sustituye a `getPublishedProduct`: textos, opciones con sus etiquetas en ese idioma, variantes activas con precio, "antes", cantidad neta, SKU y stock disponible (`lotsByVariant` + `availableStock`), galería con tamaños (incluido el grande del zoom) y variantes asignadas, y la categoría principal para los breadcrumbs.
- `"use cache"` con `catalog` + `stock:{id}` y `cacheLife("hours")`, igual que los listados (F-021 D-3): una venta o una entrada de stock de cualquier variante regenera la ficha en el siguiente acceso.
- Ninguna consulta desde el navegador: la isla solo usa los datos que recibe (constitución IX).

## Rutas, acciones y contratos
- `src/app/(frontend)/[locale]/products/[slug]/page.tsx`: la ficha.
- `src/app/(frontend)/[locale]/products/[slug]/actions.ts`: `addToCart(formData)` (Server Action) → `{ ok: false, message }` hasta F-030.
- `src/proxy.ts`: llama a `isProductPath`/`archivedRedirect` para las rutas `/{locale}/{segmento de productos}/{slug}`.
- `src/domain/products/product-page.ts`: `defaultVariant`, `variantFor(values)`, `availableValues`, `buttonState`, `photosFor(variantId)`.
- Mensajes nuevos en `messages/{es,en,de}.json`: `ProductPage` (atributos, agotado, ref., cantidad, añadir, agotado, vuelve pronto, ampliar foto, foto n de N, cerrar, anuncio del cambio, el carrito llega pronto).

## Componentes de interfaz
- Server Components: `ProductGallery`, `ProductDetails` (los `<details>`), `PurchaseForm` (el formulario sin JavaScript).
- **Cliente:** `VariantPicker` (isla, ver D-2): envuelve el bloque de compra y la galería que pinta el servidor (`children`), y solo cambia texto, atributos `hidden` y la URL. Objetivo ≤ 4 kB; se mide en el build y con Lighthouse (`resource-summary:script:size` ≤ 200 kB).

## Pruebas
- **Unitarias (100 % en `src/domain/products/product-page.ts`):** variante por defecto (con stock primero, todas agotadas, sin atributos); variante por combinación (existe, no existe, inactiva); valores disponibles y desactivados; estado del botón (con stock, agotado limitado, agotado reponible); fotos por variante; `?v=` válido, inválido y vacío.
- **Unitarias (`src/lib/product-gate.ts`, integración con Postgres):** publicado pasa, oculto → 404, archivado → categoría principal, sin categoría → Todos los productos.
- **E2E (`e2e/product-page.spec.ts`, móvil y escritorio, axe en cada estado):**
  - CA-2/CA-3: nombre, precio con "antes", precio por unidad y solo los apartados con texto, desplegables con teclado.
  - CA-4: cambiar de tamaño con teclado → precio, SKU, foto y URL `?v=` cambian sin recargar; abrir con `?v=` de otra variante la selecciona; `?v=` inexistente deja la de por defecto; una variante sin stock se puede elegir y dice "Agotado".
  - CA-5: edición limitada sin stock → botón "Agotado" desactivado.
  - CA-6: lote de 3 → "Solo quedan 3".
  - CA-7: miniatura lleva a su foto; "Ampliar" abre el diálogo con teclado, el foco queda dentro, Escape cierra y vuelve al botón; la imagen grande no se pide antes de abrir.
  - CA-5/CA-8 (hasta F-030): "Añadir al carrito" anuncia "El carrito llega pronto".
  - Casos límite: producto oculto → 404 en el primer acceso; archivado → 301 a su categoría.
- **Lighthouse (CA-10):** la ficha de ejemplo en los 3 idiomas (ya está en Lighthouse CI desde F-010), con LCP en la foto principal y el JavaScript por debajo de 200 kB.

## Dependencias nuevas
Ninguna. JavaScript nuevo en el navegador: la isla `VariantPicker` (≤ 4 kB, constitución IX).

## Comprobación de la constitución
- [x] **I. Lighthouse ≥ 90 × 4:** foto principal con prioridad (LCP), tamaños fijos (sin CLS), una sola isla pequeña; medido en Lighthouse CI en los 3 idiomas.
- [x] **II. Accesibilidad AA:** radios nativos en `fieldset`, `<details>`, `<dialog>` modal nativo, región viva para el cambio de variante y para el botón, objetivos de 44 px, axe en cada estado.
- [x] **III. SEO e i18n:** HTML completo del servidor con la variante por defecto; una URL canónica sin `?v=`; 404 y 301 reales; textos en mensajes o en la base de datos.
- [x] **IV. Integridad del dominio:** solo lee stock; el precio mostrado no se usa para cobrar; la acción del botón valida en el servidor.
- [x] **V. Pruebas:** unitarias al 100 % del dominio de la ficha, integración del filtro de productos, E2E de CA-2…CA-7 en móvil y escritorio.
- [x] **VI. Seguridad y privacidad:** sin datos personales ni terceros.
- [x] **VII. Simplicidad:** galería, zoom y apartados con HTML nativo; una isla.
- [x] **IX. Servidor primero:** una isla justificada (cambio de variante sin recargar y URL), con su peso medido; ninguna consulta desde el navegador.

## Dudas
- **D-1 (propuesta: mantener `/es/productos/{slug}`):** CA-1 dice `/{locale}/p/{slug}`, pero F-010 D-3 ya eligió el segmento traducido, que está en producción, en el menú, en los listados y en Lighthouse. Se actualiza CA-1. Alternativa: cambiar a `/p/{slug}` y redirigir (301) las URLs actuales.
- **D-2 (propuesta: una isla `VariantPicker` sobre HTML del servidor, y zoom con *Invoker Commands*):** la isla cambia texto, fotos y URL; la galería y el zoom son nativos, con unas líneas de respaldo dentro de la misma isla para navegadores sin *Invoker Commands*. Alternativa sin JavaScript: radios + reglas CSS `:has()` generadas por producto para mostrar el precio de cada combinación; no puede cambiar la URL (CA-4) y las reglas crecen con cada combinación.
- **D-3 (propuesta: botón y formulario reales, carrito en F-030):** F-030 depende de F-022, así que el carrito aún no existe. La ficha lleva el formulario definitivo (Server Action `addToCart`), que hasta F-030 responde "El carrito llega pronto". CA-8 (confirmación y número del carrito) se prueba en F-030. Alternativa: ocultar el botón hasta F-030 (CA-2 y CA-5 quedarían a medias).
- **D-4 (propuesta: 404 y 301 en el proxy, con un filtro de productos):** con Cache Components, el primer acceso sin caché a un producto que no existe responde 200 + `noindex` (lo vimos en F-010/F-012), y una redirección desde la página tampoco sería un 301 real. El filtro del proxy, como el de categorías (F-020 D-5), lo resuelve antes de renderizar. Alternativa: `permanentRedirect`/`notFound` en la página, aceptando el primer acceso 200.
- **D-5 (propuesta: lo que depende de features pendientes llega con ellas):** el precio de promoción con F-017 (ahora se muestra el precio "antes" de la variante, F-011), "Reservar" con F-060, "Avísame" con F-063 y el contenido de los packs (CA-9) con F-015. Las funciones ya distinguen esos casos. Alternativa: esperar a F-017 y F-015 para hacer F-022.
- **D-6 (propuesta: variante por defecto = primera activa con stock, en el orden de los atributos):** así la ficha no abre en una variante agotada si hay otra disponible. Alternativa: la más barata, o siempre la primera.

## Riesgos y alternativas
| Riesgo | Mitigación |
|---|---|
| *Invoker Commands* no están en todos los navegadores | Respaldo de unas líneas en la isla; sin JavaScript, el botón de zoom es además un enlace a la foto grande |
| La isla crece | Objetivo ≤ 4 kB, medido en el build; no importa librerías; la galería y el formulario son HTML del servidor |
| La variante de `?v=` se aplica tras hidratar (parpadeo) | La URL compartida es la canónica sin `?v=`; con `?v=` el cambio ocurre antes de que el usuario interactúe y no mueve el diseño (mismos tamaños) |
| Cada venta regenera la ficha | Solo la de ese producto (`stock:{id}`), en el siguiente acceso |
| El filtro de productos añade una consulta al proxy | En memoria 60 s, como el de categorías; si falla, deja pasar y la página decide |

## Notas de implementación (29-11-2026)
- **La isla no reescribe textos:** el servidor pinta, además del bloque de la variante por defecto, un bloque oculto y desactivado (`<fieldset hidden disabled>`) por cada otra variante con su precio, stock, SKU y botón. `VariantPicker` solo muestra el bloque de la variante elegida, oculta las fotos que no son suyas, marca los valores agotados, ajusta el máximo de la cantidad, escribe `?v=` y anuncia el cambio (texto que también trae el servidor). Así la isla no lleva mensajes ni formatos de precio y se queda en unas decenas de líneas.
- **Combinaciones que no existen:** en lugar de desactivar valores (con varios atributos el cliente podía quedarse sin salida), elegir un valor sin variante con los demás valores salta a la primera variante con ese valor (`variantFor`). Los valores que llevan a una variante sin stock dicen "(agotado)".
- **La acción del botón** está en `src/lib/cart-actions.ts`: `addToCart` (la llama la isla y anuncia la respuesta) y `submitToCart` (el formulario sin JavaScript). Resuelve la variante con los valores de los atributos enviados, no con un id oculto, para que funcione igual sin JavaScript.
- **Filtro de productos:** `src/lib/product-gate.ts` (una consulta a `products`, `products_locales` y `products_rels`); la categoría principal del archivado la resuelve `firstVisibleCategoryPath` del filtro de categorías.
- **Zoom:** el cierre es un `<form method="dialog">`, que funciona en cualquier navegador; solo la apertura usa *Invoker Commands*, con respaldo en la isla. `closedby="any"` cierra al pulsar fuera.
- **Peso de la isla:** 2,6 kB minificada, 1,3 kB con gzip (sin React ni la referencia a la Server Action, que Next ya carga).
- **Filtro de productos, 10 s:** la copia en memoria vive 10 s (no 60 s como la de categorías): un producto recién archivado u oculto sale de la tienda en ese tiempo; uno recién publicado aparece en unos 5 s.
- **F-030** recibe CA-8 como su CA-10.
