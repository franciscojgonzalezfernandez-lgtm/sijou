# F-024 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (05-12-2026, PR #75) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-024-inicio-editable` |

## Resumen técnico
La portada pasa a ser un **global de Payload, `home` («Portada»)**, con un campo de **bloques reordenables** (CA-1) y **borradores** (versiones de Payload con `drafts`). La administradora edita, guarda el borrador, lo **previsualiza en la tienda real** (CA-4) y publica. Publicar exige los textos y los textos alternativos en es, en y de (CA-2). La regla vive en `src/domain/home/` y se prueba al 100 %.

La **barra de avisos** es otro global, `announcement` («Barra de avisos»), porque sale en todas las páginas y no solo en la portada (CA-3). Se muestra encima de la cabecera solo si está activa y dentro de sus fechas. La caché dura como mucho hasta el próximo inicio o fin, así que **caduca a su hora** sin que nadie guarde nada (el mismo truco que las promociones de F-017).

Todo se renderiza en el servidor. La única isla de cliente nueva es el **carrusel del banner principal** (CA-6), que solo sirve para pasar, pausar y reanudar las diapositivas. La primera imagen es el LCP y lleva `fetchpriority="high"` (CA-5).

Mientras la portada no tenga bloques publicados, se sigue viendo el **hero «Brisa» de F-027**. Así el despliegue no deja la portada vacía, y producción no cambia hasta que la clienta publique su primera portada.

## Modelo de datos

### Global `home` («Portada», grupo «Tienda»)
- `versions: { drafts: true }` y `readVersions` limitado a usuarios del panel (CA-4).
- `blocks` (`type: "blocks"`, reordenables arrastrando, CA-1), con como mucho un banner principal y siempre el primero (D-3):
  - **`hero`, «Banner principal»**: `slides` (de 1 a 5). Cada diapositiva lleva:
    - `image` (upload a `media`; el texto alternativo localizado ya existe en `media`);
    - `title`, `text` y `buttonLabel`, todos localizados;
    - `link`, que se elige con el enlace de D-4.
  - **`featuredProducts`, «Productos destacados»**: `title` (localizado) y `products` (relación con `products`, de 1 a 12, ordenados a mano). El selector solo ofrece productos `standard` y `pack` (`admin.custom.where`, como en F-016), nunca packaging.
  - **`featuredCollection`, «Colección destacada»**: `collection` (relación con `product-collections`) y `limit` (de 4 a 12, 8 por defecto). Muestra el nombre y la descripción de la colección, sus primeros productos en su orden y un enlace a la colección.
  - **`textImage`, «Texto con imagen»**: `title` y `text` (localizados), `image`, `imageSide` (izquierda o derecha) y un `link` opcional (D-4).
  - **Artículos recientes del blog**: no se crea ahora (D-2). F-051 lo añade.
- **Migración `add_home`**: tablas del global, de sus bloques y de sus versiones (`_home_v…`), generadas por Payload.

### Global `announcement` («Barra de avisos», grupo «Tienda»)
- `active` (checkbox), `text` (localizado, como mucho 120 caracteres), `link` (opcional, D-4), `startsAt` y `endsAt` (opcionales, fecha y hora de Zúrich).
- Sin borradores: la barra es un único texto. «Activa» hace de publicar, y activarla exige el texto en los 3 idiomas (CA-2, CA-3).
- **Migración `add_announcement`**.

### Enlace (D-4)
Un grupo de campos que se reutiliza en el banner, el texto con imagen y la barra:
- `type`: Producto, Categoría, Colección, Página fija (Todos los productos, Destacados, Ofertas) o URL externa.
- Según el tipo, una relación o una URL `https://`.

Al renderizar, el enlace se resuelve **en el idioma de la página** con los slugs traducidos de la base de datos. Si apunta a un producto archivado o a una categoría oculta, el botón no se pinta y el bloque sigue en pie (caso límite).

## Reglas (`src/domain/home/`, 100 % de ramas)
- **`homeReadiness(blocks)`** devuelve la lista de lo que falta para publicar:
  - títulos, textos y botones de cada bloque en es, en y de;
  - el texto alternativo en los 3 idiomas de cada imagen usada (CA-2);
  - un banner sin diapositivas o con un enlace vacío;
  - un bloque de destacados sin productos.

  Se llama en `beforeChange` solo cuando `_status` pasa a `published`: los borradores pueden estar a medias.
- **`announcementVisible(bar, now)`** decide si la barra sale: activa, `startsAt ≤ now` y `now < endsAt`. **`announcementCacheSeconds(bar, now)`** da los segundos hasta el próximo inicio o fin (como mucho una hora). Ambas cubren CA-3 y su caducidad «a su hora».
- **`announcementReadiness(bar)`** pide el texto en los 3 idiomas para activarla, y que el fin sea posterior al inicio.
- **`resolveLink(link, locale)`** es pura: convierte el enlace ya cargado en un `href` del idioma activo, o `null` si su destino ya no es visible.
- **`carouselStep(index, count)`** y **`shouldAutoplay({ reducedMotion, paused, hovered, focused })`** sostienen la lógica del carrusel (CA-6).

## Servidor (`src/lib/home.ts`)
- **`getHome(locale, { draft })`**:
  - sin borrador, con `"use cache"` y las etiquetas `HOME_TAG`, `CATALOG_TAG` y el `stockTag` de cada producto que se muestra;
  - con borrador (vista previa), sin caché.

  Lee el global con `depth` suficiente para las imágenes. Los productos de los bloques se pintan con la **misma tarjeta y la misma función que los listados**: se extrae `cardsFor(payload, locale, ids)` de `listingPage` en `listing.ts`, que filtra con `shopProductWhere`. Un producto archivado, oculto o sin variante activa simplemente no sale (caso límite). Si un bloque se queda sin productos, se omite entero.
- **`getAnnouncement(locale)`** (`"use cache"`, etiqueta `ANNOUNCEMENT_TAG`, `cacheLife` según `announcementCacheSeconds`).
- Los hooks `afterChange` de los dos globals revalidan su etiqueta. La auditoría de F-018 (`auditGlobalHooks`) registra los cambios de ambos.

## Rutas, acciones y contratos
- **`/[locale]`** (portada): pinta los bloques publicados en orden, o el hero de F-027 si no hay ninguno. El `<h1>` es el título de la primera diapositiva; en un banner sin título, un `<h1>` solo para lectores de pantalla con el nombre de la tienda. *(Cambio en F-071: con varias diapositivas también, porque al girar el banner la página se quedaba sin `<h1>`.)*
- **Vista previa (CA-4):** `GET /api/home-preview?locale=es`, en `src/app/(payload)/api/home-preview/route.ts`.
  - Comprueba la sesión del panel con `payload.auth`. Sin sesión, responde 401.
  - Con sesión, activa `draftMode()` y redirige a `/{locale}`, que entonces lee el borrador sin caché.
  - Un aviso fijo «Vista previa · Salir» lleva a `/api/home-preview/exit`, que apaga el modo borrador.
  - En el panel, el botón «Vista previa» del global abre esa URL (`admin.preview`).
  - Va bajo `/api` para que el `proxy` de next-intl no la toque. Una ruta estática gana a la `[...slug]` de Payload.
- **Barra de avisos:** `SiteHeader` la pinta encima de todo (`<aside aria-label>`, con un enlace si lo tiene), en un `Suspense` propio para que su caché corta no arrastre la del resto de la cabecera.

## Componentes de interfaz
| Pieza | Tipo | Notas |
|---|---|---|
| `src/components/home/blocks.tsx` | Server Component | Recorre los bloques y pinta cada uno |
| `src/components/home/hero-banner.tsx` | Server Component | Todas las diapositivas en HTML (sin JS se ven en columna con scroll-snap). La primera imagen con `fetchpriority="high"` y `loading="eager"`, el resto `lazy`; `sizes` y `srcset` con `responsiveImage` |
| `src/components/home/carousel.tsx` | Isla `"use client"` | Ver la justificación abajo. Pinta el botón de pausa y reproducción, «anterior» y «siguiente», y anuncia «Diapositiva 2 de 3» en una región `aria-live="polite"` solo cuando el cambio lo pide el usuario |
| `src/components/home/featured-products.tsx`, `featured-collection.tsx` | Server Component | `ProductGrid` de F-021, la misma tarjeta (con la aparición de F-027) |
| `src/components/home/text-image.tsx` | Server Component | Imagen `lazy`, texto y enlace |
| `src/components/shell/announcement-bar.tsx` | Server Component | Contraste AAA, alto fijo reservado para no mover el diseño (CLS) |
| `src/components/home/preview-notice.tsx` | Server Component | Solo en modo borrador |

**Por qué existe la isla del carrusel (constitución IX):** CA-6 pide rotación automática que se para con el ratón encima, con el foco dentro o con `prefers-reduced-motion`, y que tenga un botón de pausa. Con CSS solo no se puede pausar una rotación de forma accesible ni recordar la pausa. La isla no pinta contenido: toma las diapositivas que ya vienen del servidor (sin JavaScript se ven en una tira con scroll-snap) y, al cargar, las apila en una misma celda de rejilla y las pasa cada 5 s con una ráfaga de «brisa» en CSS (máscara que barre de derecha a izquierda, texto que sube por pasos, foto que se asienta). El paso lo marca el fin de la animación de la línea de progreso, así la pausa congela la línea y el tiempo a la vez. Presupuesto: **≤ 2 kB comprimidos**, que se miden antes y después. Con una sola diapositiva no se monta.

**Parallax (CA-7):** la spec lo deja a la fase de diseño. F-024 reutiliza la aparición al bajar de F-027 (`reveal`, CSS con `animation-timeline`), y el parallax propio de la portada se diseña en **F-026** (D-5).

## Panel
- «Portada» y «Barra de avisos» en el grupo **Tienda**, con descripciones en español en cada bloque y campo. Ejemplo: «Las imágenes necesitan texto alternativo en los 3 idiomas (se edita en Medios).»
- Botones nativos de Payload: «Guardar borrador», «Vista previa» y «Publicar». Si falta algo para publicar, el error lo dice con la lista de `homeReadiness` (por ejemplo, «Banner principal · diapositiva 2: falta el título en alemán»).

## Datos de demostración (D-6)
`pnpm demo` rellena la portada **solo si está vacía**:
- un banner de 2 diapositivas con fotos de demostración;
- «Productos destacados» con 4 productos demo;
- la colección demo;
- un bloque de texto con imagen.

Marca la portada como de demostración (`demoKey`). `pnpm demo --remove` la vacía solo si sigue siendo la de demostración. Nunca pisa una portada que haya editado la clienta. La barra de avisos de demostración se crea inactiva.

## Decisiones (aprobadas el 04-12-2026)
- **D-1 (un global con bloques y borradores de Payload):** la portada es única, y los bloques de Payload dan el orden por arrastre, la validación por bloque, el historial de versiones y la vista previa sin código propio. *Alternativa:* una colección `pages` con una página «inicio». Sería más general y la podría reutilizar F-050, pero hoy es una abstracción «por si acaso» (constitución VII).
- **D-2 (el bloque del blog llega con F-051):** sin blog no hay artículos que listar, y un bloque vacío en el panel confunde. F-051 añade el tipo de bloque `recentPosts` al global, con su migración. Se anota en la spec de F-051. *Alternativa:* crearlo ya y no pintarlo hasta que haya artículos.
- **D-3 (un solo banner principal, siempre arriba):** CA-5 pide que su imagen sea el LCP, y eso solo es cierto si va primero. La validación rechaza un segundo banner o uno en otra posición. *Alternativa:* permitir banners en cualquier sitio y dar prioridad solo al primero.
- **D-4 (enlaces por tipo, no URL a mano):** un enlace a un producto o una categoría sigue funcionando en los 3 idiomas y cuando cambia un slug. Una URL pegada a mano se rompería. Los enlaces externos se admiten solo con `https://`. *Alternativa:* una URL localizada escrita a mano, más simple pero frágil.
- **D-5 (parallax en F-026):** CA-7 depende del diseño visual, que es F-026. F-024 entrega los bloques con la aparición de F-027 y deja el sitio preparado (cada bloque es una `<section>` con su clase). *Alternativa:* un parallax provisional ahora, que habría que rehacer.
- **D-6 (portada de demostración solo si está vacía):** así producción enseña una portada completa mientras exista el catálogo demo, sin riesgo de pisar la real. *Alternativa:* no crear portada demo y seguir con el hero de F-027 hasta que la clienta publique.
- **D-7 (umbral de Lighthouse de la portada):** CA-5 pide ≥ 90 en las 4 categorías. La constitución bajó Rendimiento a 85 el 30-11-2026 por la variación del preview compartido. Propuesta: la puerta sigue en 85 como en el resto, y el PR muestra las cifras de la portada contra el objetivo de 90. Si queda por debajo de 90, se explica por qué. *Alternativa:* una aserción propia de 90 solo para `/es`, `/en` y `/de`.

## Dependencias nuevas
Ninguna. Sin librería de carrusel: el scroll-snap nativo y unas pocas líneas de la isla bastan.

## Comprobación de la constitución
- [x] **I. Lighthouse:**
  - La portada ya está en `lighthouserc.cjs` en los 3 idiomas, y la portada demo se audita también en producción (D-6).
  - La imagen LCP va con prioridad, con `srcset` y tamaño reservado (CLS 0). La barra de avisos tiene alto reservado.
  - Isla de ≤ 2 kB (D-7).
- [x] **II. Accesibilidad:**
  - El carrusel cumple el patrón de la WAI (región con `aria-roledescription="carrusel"`, diapositivas etiquetadas «1 de 3», controles con nombre).
  - Pausa visible, parada con el ratón encima o el foco dentro, y sin rotación con movimiento reducido (WCAG 2.2.2, CA-6).
  - Textos alternativos obligatorios (CA-2) y axe en cada prueba.
- [x] **III. SEO e i18n:**
  - Todos los textos salen de la base de datos en es, en y de, o de `messages` (controles del carrusel, aviso de vista previa).
  - HTML completo en el servidor; los canonical y hreflang de la portada no cambian.
  - La vista previa no se indexa: es modo borrador, solo con sesión.
- [x] **IV. Integridad del dominio:** no toca stock ni dinero. Los precios de las tarjetas salen de la misma función que los listados, con promociones.
- [x] **V. Pruebas:** abajo.
- [x] **VI. Seguridad:**
  - La vista previa y la lectura de borradores exigen sesión del panel; los globals solo los editan usuarios del panel.
  - Las URL externas se limitan a `https://`.
- [x] **VII. Simplicidad:** dos globals y los bloques de Payload; sin colección de páginas genérica (D-1).
- [x] **IX. Servidor primero:** una isla, justificada arriba.

## Pruebas
- **Unitarias (100 % de ramas en `src/domain/home/`):**
  - `homeReadiness`:
    - falta un idioma en el título, el texto, el botón o el texto alternativo;
    - banner sin diapositivas, segundo banner, banner que no va primero;
    - destacados vacíos (CA-1, CA-2).
  - Barra de avisos:
    - `announcementVisible` antes del inicio, en el instante exacto, después del fin, sin fechas e inactiva;
    - `announcementCacheSeconds` y `announcementReadiness` (CA-3).
  - `resolveLink`, por tipo y con un destino que ya no es visible.
  - `carouselStep` y `shouldAutoplay` (CA-6).
- **Integración (Postgres real):**
  - un borrador no cambia la portada publicada;
  - publicar sin alemán se rechaza, y con los 3 idiomas se acepta;
  - un producto destacado que se archiva desaparece del bloque, y el bloque se omite si se queda vacío (caso límite);
  - el packaging no se puede destacar;
  - la barra de avisos fuera de fechas no se devuelve.
- **E2E (móvil y escritorio, axe en cada página):**
  - **Portada (CA-1, CA-2, CA-4, HU-1):**
    - en el panel, cambiar el título del banner en los 3 idiomas y guardar el borrador; la portada pública aún no cambia;
    - «Vista previa» muestra el cambio, y publicarlo lo hace visible en `/es`, `/en` y `/de`.
  - **Carrusel (CA-6):** pausa y reproducción con teclado; no rota con `reducedMotion: "reduce"`; con el foco dentro no rota.
  - **Barra de avisos (CA-3, HU-2):**
    - se activa y se ve en cualquier página;
    - con un fin a pocos segundos, desaparece tras recargar sin volver a guardar.
  - **Imagen LCP (CA-5):** la primera imagen del banner lleva `fetchpriority="high"`.

## Riesgos y alternativas
- **Borradores en un global (primera vez en el proyecto):** las tablas de versiones crecen con cada guardado. Se limita con `versions.maxPerDoc: 20`.
- **`draftMode` con Cache Components:** en modo borrador, Next sirve la página sin la caché de `"use cache"`. Se prueba en integración y en E2E antes de dar la vista previa por buena.
- **La barra de avisos en cada página** añade una lectura en caché por página. Es una fila, y se reutiliza hasta su próximo cambio de estado.
- **Peso de la portada:** varias imágenes grandes. Solo la primera es `eager`; las demás son `lazy`, y las diapositivas ocultas no se descargan hasta que se acercan.
- **El hero de F-027 y el banner nuevo:** si la clienta publica un banner sin imagen artística, se pierde la rama animada de la portada. F-026 decidirá si la rama vive como decoración del banner.

## Notas de la implementación
- **Sin barra de avisos de demostración:** `pnpm demo` solo rellena la portada. La barra nace inactiva y vacía, así que no hacía falta crearla.
- **Relaciones de los globales (`validateForAdmins`, `src/globals/fields.ts`):** Payload comprueba las opciones de una relación de un global sin el permiso total de la API local, así que un guion de servidor (la demo, sin usuario) no podía leer ningún producto y todo salía «inválido». Ahora se comprueban solo cuando guarda una administradora; la tienda descarta al leer cualquier cosa que no sea un producto visible. El envase se excluye en el selector y en la validación (`NOT_PACKAGING`).
- **Pruebas de integración en serie** (`fileParallelism: false`): la portada y la barra son filas únicas y dos ficheros a la vez se pisaban.
- **Pruebas E2E de F-027 y la de humo:** con una portada publicada (la demo en CI y producción) ya no sale el hero «Brisa». `breeze.spec.ts` vacía la portada bajo el candado `home` mientras prueba el hero y la restaura después (en producción se salta); la de humo comprueba que hay un `h1`, sea cual sea.
- **Accesibilidad del panel:** el global con borradores trae controles de Payload que axe rechaza. `src/components/admin/AccessibleControls.tsx` (proveedor del panel) nombra el desplegable de publicación y corrige el nombre de la pestaña «Versiones»; `custom.scss` sube el contraste de «Añadir bloque». La franja del banner es enfocable (`tabIndex=0`) porque se desplaza (WCAG 2.1.1).
- **Caducidad a su hora y caché corta (`timedCacheLife`, `src/domain/home/announcement.ts`):** una entrada de caché que caduca en menos de 5 minutos no entra en el prerenderizado; Next registra «Unexpected cache miss after cache warming» en cada página y alguna navegación del cliente fallaba (lo vio la CI). Así que la caché nunca caduca antes de 5 minutos: si el cambio (inicio o fin de la barra, fechas de la colección destacada) está más lejos, caduca justo a su hora; si está más cerca, puede llegar **hasta 5 minutos tarde**. La E2E comprueba la barra con una fecha de fin ya pasada; el cálculo, las pruebas unitarias.
- **Motivo del rechazo en el propio mensaje:** en algunas compilaciones de producción la respuesta REST de Payload perdía la lista de motivos (`data`) de un global y solo decía «The following field is invalid: blocks». Cada motivo va también como `label`, así que el mensaje lo incluye siempre.
- **Vista previa y registros de Next:** en modo borrador Next se salta todas las cachés y registra el mismo «Unexpected cache miss» en cada página que abre la administradora. Solo pasa en su sesión de vista previa; las páginas se ven bien y el resto de visitantes no se ve afectado.
- **Vista previa en WebKit sobre http:** Next marca la cookie del modo borrador como `Secure` fuera de `next dev`, y WebKit la descarta en `http://localhost`. En https (previews y producción) funciona; la E2E se salta ese paso solo en WebKit sobre http.
