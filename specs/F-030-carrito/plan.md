# F-030 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (06-12-2026). D-1…D-6 aprobadas el 06-12-2026 |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-030-carrito` |
| Depende de | F-022 ✅, F-015 ✅, F-016 ✅, F-017 ✅; **F-031 implementada** (CA-4); F-007 para la parte con cuenta de CA-1 (D-2) |

## Resumen técnico
El carrito de un invitado vive **en una cookie del servidor** (`cart`, `httpOnly`), no en la base de datos (D-1). La cookie guarda solo identificadores y cantidades: `variantId`, cantidad y el precio que vio el cliente al añadir, más el país de envío y el packaging elegidos. **Nada de lo que trae la cookie se da por bueno** (constitución IV): en cada lectura el servidor vuelve a leer variantes, stock, promociones, packaging y envío, y construye la vista del carrito con una **función pura** (`src/domain/cart/`) que marca las líneas no disponibles, ajusta cantidades al stock, avisa de cambios de precio y calcula los totales en céntimos.

Todas las acciones son **Server Actions con formularios**, así el carrito funciona sin JavaScript. Una isla pequeña solo anuncia los cambios a los lectores de pantalla y actualiza el número de la cabecera (`notifyCartChange`, F-020).

La cookie caduca a los 30 días desde el último cambio (CA-8) sin cron ni limpieza. No reserva stock (CA-7). La parte con cuenta (CA-1: carrito guardado en la cuenta y fusión al iniciar sesión) deja hecha y probada la regla de fusión, pero se conecta en F-007, que es la que crea las cuentas de cliente (D-2).

## Modelo de datos
**Sin tablas ni migraciones en esta feature** (D-1).

### Cookie `cart`
- `httpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, `Max-Age` = 30 días, renovado en cada cambio (CA-8).
- Valor: JSON en base64url, versionado: `{ "v": 1, "l": [[variantId, cantidad, precioVisto]], "c": "CH", "p": packagingId }`. `precioVisto` en céntimos, para detectar el cambio de precio (caso límite).
- Límites: 50 líneas y 99 unidades por línea (además del stock). Por encima, la acción responde con un mensaje y no cambia nada. Unos 1,2 kB en el peor caso.
- Si la cookie no se puede leer o su versión es otra, se trata como carrito vacío y se reescribe.
- Sin datos personales: es una cookie estrictamente necesaria (no pide consentimiento; se anota para F-053).

### Cookie `cart_count`
Ya existe (F-020 CA-8). Legible por el navegador, solo un número. Se escribe en cada cambio junto con `cart`.

## Reglas (`src/domain/cart/`, 100 % de ramas)
- **`parseCart(raw)` / `serializeCart(cart)`**: validan la forma (enteros positivos, sin `variantId` repetidos, país ISO de 2 letras, límites). Lo que no cuadra se descarta en silencio.
- **`addLine(cart, variantId, qty, price)`**: suma a la línea si ya existe (CA-1, HU-1). **`setQuantity`**, **`removeLine`**, **`setCountry`**, **`setPackaging`**.
- **`mergeCarts(account, guest)`**: suma cantidades por variante, conserva el país y el packaging de la cuenta si los tiene, si no los del invitado (CA-1). La usará F-007.
- **`reconcile(cart, catalog)`** → la vista del carrito. `catalog` es lo que leyó el servidor: por variante, si se vende, stock disponible, precio con promoción y precio base. Cada línea sale con uno de estos estados:
  - `ok`;
  - `unavailable`: producto despublicado, variante desactivada, packaging o borrada. Se muestra marcada y **no cuenta** para el total (CA-6);
  - `clamped`: el stock bajó por debajo de la cantidad. La cantidad baja al stock y se marca (CA-3);
  - `soldOut`: sin stock. Se marca, no cuenta y se ofrece quitarla (CA-3);
  - y por separado `priceChanged` con el precio anterior, si el precio actual no es `precioVisto` (caso límite).
  Devuelve también la cookie corregida (cantidades ajustadas, precios vistos al día), que se guarda en la siguiente acción (D-4).
- **`cartTotals(lines, packaging, shipping)`** → en céntimos: `subtotal` (líneas `ok`/`clamped` al precio base), `discounts` (lo que restan las promociones, fila «Descuentos»), `packaging` (`packagingAmount`, F-016), `shipping` (`charged` de F-031) y `total` = subtotal − descuentos + packaging + envío (CA-5). El envío se calcula sobre subtotal − descuentos, que es el «subtotal» de F-031 (su D-3). Sin decimales en coma flotante: todo con `toRappen`.

## Servidor
- **`src/lib/cart.ts`**:
  - `readCart()` / `writeCart(cart)`: lee y escribe las dos cookies (`cookies()` de Next).
  - `cartView(locale)`: lee la cookie y, **en paralelo y sin caché**, las variantes de las líneas con su producto y su primera foto, `availabilityOf` (stock, packs incluidos, F-015), los precios (`linePrices`, nuevo) y el packaging (`resolveChosenPackaging`, F-016) y el envío (`shippingCountries`, `quoteFor` y `resolveCountry`, F-031). Llama a `reconcile` y `cartTotals`.
- **`linePrices(variantIds)`** en `src/lib/promotions.ts`: lo mismo que `linePrice` pero para varias variantes con dos consultas en total, en vez de dos por línea.
- **`src/lib/cart-actions.ts`** (Server Actions; cada una vuelve a comprobar todo en el servidor, escribe las dos cookies y devuelve `{ ok, message, count }`):
  - **`addToCart`**: completa el último paso que dejó F-022 (CA-10): añade la línea con su precio actual, respetando el stock **sumando lo que ya hay en el carrito** (CA-3).
  - **`updateLine`** (cantidad, o 0 para quitar), **`removeLine`**, **`chooseCountry`**, **`choosePackaging`**, **`acknowledgeCart`** (guarda la cookie corregida por `reconcile`, D-4).
  - `submitToCart` (sin JavaScript) sigue igual y la ficha muestra el mensaje con su recarga.

## Rutas
- **`/[locale]/cart`** (ya existe, hoy vacía): pasa a ser dinámica por leer cookies. El `PageShell` sigue estático y el contenido del carrito va en un `<Suspense>` con un esqueleto (Cache Components). Sigue con `noindex`.

## Componentes de interfaz
- **`CartPage`** (Server Component): lista de líneas, selector de país, opciones de packaging y resumen. Carrito vacío: el mensaje y el enlace actuales.
- **`CartLine`** (servidor): foto (`next/image` con su texto alternativo), nombre enlazado a la ficha, variante, precio unitario (precio tachado si hay promoción, como en F-022), formulario de cantidad (`<input type="number">` con `min`/`max` y botón «Actualizar»), subtotal y botón «Eliminar» (CA-2). Las marcas (no disponible, cantidad ajustada, precio cambiado) son texto visible, no solo color (CA-9).
- **Envío**: `<select>` nativo con `shippingCountries(locale)`, Suiza primero, y botón «Calcular» que la isla oculta y sustituye por envío al cambiar (CA-4). Debajo, «Envío: X CHF» o «Gratis» y «Te faltan X CHF para el envío gratis».
- **Packaging**: radios nativos con foto pequeña, nombre y precio («Sin packaging» por defecto). Si la opción elegida deja de ofrecerse, se quita con un aviso (F-016).
- **`CartSummary`** (servidor): subtotal, descuentos, packaging, envío y total en CHF (CA-5). El botón «Pagar» queda desactivado con el texto «Pago disponible pronto» hasta F-032.
- **`CartLiveRegion`** (isla de cliente, ~1,5 kB): envuelve los formularios con `useActionState`, pone el mensaje del servidor en una región `aria-live="polite"`, devuelve el foco al campo o a la línea siguiente al eliminar, y llama a `notifyCartChange(count)` (CA-9, CA-10). Sin ella todo funciona con recargas (D-3).
- **Ficha (F-022)**: `purchase-form.tsx` ya usa la región y el mensaje que devuelve `addToCart`; solo cambia el mensaje («Añadido a la cesta») y se añade la llamada a `notifyCartChange`.

## Textos
Nuevos mensajes en el espacio `Cart` (es, en, de): líneas, estados, resumen, envío, packaging, avisos y anuncios. Nada escrito en el código (constitución III).

## Dependencias nuevas
Ninguna.

## Decisiones (aprobadas el 06-12-2026)
- **D-1 (propuesta: el carrito de invitado va en una cookie, no en la base de datos):** no escribe en Neon por cada visitante que añade algo (el límite de transferencia de datos ya tumbó producción una vez), caduca solo a los 30 días sin cron (CA-8) y no guarda datos personales. Como el servidor lo recalcula todo, manipular la cookie no sirve de nada. *Alternativa:* tablas `carts` y `cart_lines` con un identificador en la cookie: permite ver los carritos en el panel y prepara F-102 (carrito abandonado), a cambio de escrituras por visita y un cron de limpieza.
- **D-2 (propuesta: la parte con cuenta de CA-1 se conecta en F-007):** todavía no existen cuentas de cliente. F-030 entrega y prueba `mergeCarts`; F-007 guarda el carrito de la cuenta y llama a la fusión al iniciar sesión, y su E2E prueba «iniciar sesión → se fusiona». Se anota en la spec de F-007. *Alternativa:* hacer F-007 antes que F-030, pero F-007 espera a los emails (F-006), que esperan al dominio (N-01).
- **D-3 (propuesta: formularios con Server Actions y una sola isla para anuncios):** el carrito funciona sin JavaScript (constitución IX) y la isla solo añade anuncios, foco y el número de la cabecera. *Alternativa:* un carrito de cliente con estado optimista: más rápido al tacto, pero más JavaScript y la lógica duplicada.
- **D-4 (propuesta: los ajustes de stock y precio se muestran al entrar y se guardan en la siguiente acción):** un Server Component no puede escribir cookies. La página muestra el carrito ya corregido y los avisos; la isla llama a `acknowledgeCart` al cargar, y sin JavaScript se guarda con el siguiente cambio. Los totales son siempre los corregidos. *Alternativa:* corregir la cookie en el proxy en cada visita a `/cart`, con una consulta a la base de datos en el proxy.
- **D-5 (propuesta: F-031 se implementa antes que F-030):** CA-4 necesita `shippingCountries` y `quoteFor`, que define el plan de F-031 (PR #76; implementado en el PR #81). F-031 puede hacerse con tarifas de demostración mientras llegan las reales (N-08). *Alternativa:* F-030 primero con el envío oculto, y añadirlo después.
- **D-6 (propuesta: Lighthouse mide también el carrito con dos líneas):** hoy Lighthouse CI ya mide `/en/cart`, `/de/warenkorb` y `/es/carrito`, pero vacíos. Se añade una segunda pasada con una cookie `cart` de dos productos del catálogo de prueba, para medir las fotos, el resumen y la isla.

## Comprobación de la constitución
- [x] **I. Lighthouse:** `/cart` ya está en Lighthouse CI; se mide también con dos líneas (D-6). Imágenes con `next/image` y tamaño fijo (sin CLS). Única isla nueva: ~1,5 kB.
- [x] **II. Accesibilidad:** formularios nativos con etiquetas, región `aria-live`, foco gestionado al eliminar, marcas con texto y no solo color; axe en cada estado del E2E (CA-9).
- [x] **III. SEO e i18n:** página `noindex` (no es contenido). Todos los textos en `Cart` (es, en, de); importes con `Intl.NumberFormat` en CHF; países con su nombre en el idioma activo (F-031).
- [x] **IV. Integridad del dominio:** el carrito no toca el stock (CA-7). Precios, stock, packaging, envío y totales se calculan en el servidor en cada lectura y acción; la cookie solo aporta identificadores y cantidades.
- [x] **V. Pruebas:** unitarias al 100 % de ramas de `src/domain/cart/`; integración contra Postgres; E2E móvil y escritorio con axe (abajo).
- [x] **VI. Seguridad y privacidad:** cookie `httpOnly`, `Secure`, `SameSite=Lax`, sin datos personales; Server Actions con la protección de origen de Next. Límites de líneas y cantidades contra abusos.
- [x] **VII. Simplicidad:** sin tablas, sin cron, sin librerías. Reutiliza `availabilityOf`, `linePrice`, `resolveChosenPackaging` y las funciones de F-031.

## Pruebas
- **Unitarias (100 % de ramas):** `parseCart`/`serializeCart` (cookie rota, versión distinta, repetidos, límites); `addLine` y `setQuantity` (suma, máximo por stock y por 99); `mergeCarts` (CA-1); `reconcile` en cada estado (CA-3, CA-6, cambio de precio); `cartTotals` con promoción, packaging, envío gratis y líneas excluidas (CA-4, CA-5).
- **Integración (Postgres real):** `cartView` con un producto, un pack y un packaging; despublicar un producto lo marca y lo saca del total (CA-6); vender stock hasta dejar menos que la cantidad la ajusta (CA-3); `addToCart` no deja superar el stock sumando lo que ya hay; ninguna acción escribe en `stock_movements` (CA-7); `linePrices` igual que `linePrice` línea a línea.
- **E2E (móvil y escritorio, axe en cada paso):** añadir 2 productos desde la ficha (el número de la cabecera cambia y se anuncia, CA-10); cambiar la cantidad y eliminar con teclado (CA-2, CA-9); cambiar de país y ver cambiar el envío y lo que falta para el envío gratis (CA-4); elegir packaging y verlo en el resumen (F-016 CA-2/CA-3); despublicar un producto en el panel y verlo marcado en el carrito (CA-6); la cookie tiene `Max-Age` de 30 días (CA-8); sin JavaScript, añadir y actualizar funcionan con recargas. «Iniciar sesión → se fusiona» se hace en F-007 (D-2).

## Riesgos y alternativas
- **F-031 sin implementar:** sin ella no hay CA-4. Mitigado con D-5 (F-031 primero) y con las funciones de envío detrás de una interfaz pequeña que el carrito ya conoce por el plan de F-031.
- **Página dinámica y rendimiento:** leer cookies hace dinámica la página. Mitigado con `PageShell` estático, el carrito en `<Suspense>` y todas las lecturas en paralelo; Lighthouse lo mide con contenido (D-6).
- **Consultas por línea:** un carrito grande podría hacer muchas consultas. Mitigado con `linePrices` y `availabilityOf` por lotes: el número de consultas no depende del número de líneas.
- **Carrito en otro dispositivo:** un invitado no lo verá en otro dispositivo. Es lo esperado sin cuenta; con cuenta lo resuelve F-007 (D-2).
- **Precio visto manipulado en la cookie:** solo sirve para mostrar el aviso de cambio de precio; el precio que cuenta es siempre el del servidor.

## Notas de la implementación
- **Reglas:** `src/domain/cart/cart.ts` (`parseCart`, `serializeCart`, `cartCount`, `addLine`, `setQuantity`, `removeLine`, `setCountry`, `setPackaging`, `mergeCarts`, `reconcile`, `merchandise`, `cartTotals`), al 100 % de ramas. Cada línea reconciliada lleva además `limit` (lo más que puede tener ahora: stock y 99), que usa el campo de cantidad.
- **Totales:** `cartTotals` se parte en dos pasos, `merchandise(lines)` (subtotal y descuentos) y `cartTotals(merchandise, packaging, envío)`, porque el envío se calcula sobre subtotal − descuentos.
- **Servidor:** `src/lib/cart.ts`: `readCart`, `writeCart` (las dos cookies; `Secure` cuando el sitio va por HTTPS, así funciona en `http://localhost`; un carrito vacío borra `cart`), `readCartCatalog` (variantes, productos, stock y precios con un número fijo de consultas), `reconcileCart` y `cartView`. En `src/lib/promotions.ts`, `pricesFor(payload, variantes)` y `linePrices(ids)`; `linePrice` pasa a usarlas.
- **Acciones:** `addToCart`, `submitToCart`, una sola `changeCart` para los formularios del carrito (el botón dice qué hacer: `intent` = `update`, `remove`, `country` o `packaging`), `submitCart` y `acknowledgeCart`.
- **País por defecto:** si el cliente no ha elegido país, el resumen calcula el envío a Suiza (si se envía allí). No estaba en el plan.
- **Corrección sobre el plan (sin JavaScript):** la página del carrito no usa `<Suspense>`. Con Cache Components el contenido de un `<Suspense>` llega en streaming y necesita un script para mostrarse, así que sin JavaScript se quedaba el esqueleto. La página lleva `export const instant = false` y se genera entera en cada petición (`ƒ` en el build).
- **Corrección sobre el plan (sin JavaScript en la ficha):** `submitToCart` lleva al carrito cuando la línea se añade; sin JavaScript la ficha no tenía forma de decir que se había añadido.
- **Corrección sobre el plan (país y packaging):** los dos formularios mantienen su botón («Calcular el envío», «Guardar el packaging») también con JavaScript. Enviar al cambiar el desplegable o el botón de radio haría un envío por cada flecha del teclado.
- **Corrección sobre el plan (fotos):** las miniaturas usan `<img>` con los tamaños de Payload, como el resto de la tienda (F-010 D-2), no `next/image`.
- **Isla:** `src/components/cart/cart-enhancer.tsx` intercepta los envíos de los formularios `data-cart-form`, llama a `changeCart`, pone el mensaje en su región `role="status"` (visible), llama a `notifyCartChange` y, al quitar una línea, lleva el foco al campo de cantidad de la siguiente (o la anterior). Al cargar, si la página trae `data-stale`, llama a `acknowledgeCart` (D-4). La ficha (`variant-picker.tsx`) llama a `notifyCartChange` con el número que devuelve `addToCart`.
- **Recarga tras la acción:** Next.js vuelve a pintar la página después de una Server Action que escribe cookies. En la ficha, el `<title>` desaparece un instante mientras llega; el E2E espera a que vuelva antes de pasar axe.
- **Lighthouse (D-6):** `lighthouse-warmup.cjs` corre ahora siempre. Vacía el carrito antes de cada URL y, para `/en/cart?lines=2`, `/de/warenkorb?lines=2` y `/es/carrito?lines=2`, añade la crema y el pack de demostración como un cliente sin JavaScript. Solo con el catálogo de demostración.
- **Pruebas:** `src/domain/cart/cart.test.ts`; `src/lib/cart.integration.test.ts` (añadir con el stock del carrito sumado, sin movimientos de stock, packaging que no es línea, vista y totales, cambiar y quitar, país y packaging no ofrecidos, producto oculto y stock vendido, cambio de precio, `linePrices` igual que `linePrice`); `e2e/cart.spec.ts` (añadir tres productos desde la ficha con el número de la cabecera, el stock del carrito sumado, líneas con foto y subtotal, cantidad y quitar con teclado y el foco, envío a Suiza y Alemania con las reglas propias bajo el candado `shipping`, packaging, producto oculto, cookie de 30 días y el flujo sin JavaScript). `e2e/product-page.spec.ts` espera ahora «Añadido al carrito.».
- **Pendiente en otras features:** guardar el carrito en la cuenta y llamar a `mergeCarts` al iniciar sesión, con su E2E (F-007, D-2); el botón «Pagar» (F-032); la cookie `cart` en la política de cookies como estrictamente necesaria (F-053).
