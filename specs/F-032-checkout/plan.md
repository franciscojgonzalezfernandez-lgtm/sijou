# F-032 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (14-12-2026). D-1…D-9 aprobadas el 14-12-2026 |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-032-checkout` |
| Depende de | F-030 ✅, F-031 ✅, F-016 ✅; N-02 (cuenta de Stripe: basta el modo de prueba para desarrollar, D-1); F-007 para la parte con cuenta de CA-2 y CA-6 (D-8) |

## Resumen técnico
El botón «Pagar» del carrito pasa a ser un formulario con una Server Action, `startCheckout`. El servidor **vuelve a leer todo** (precios, promociones, stock, país y packaging, con `reconcileCart` y las reglas de envío sin caché). Si algo ha cambiado respecto a lo que el cliente veía, vuelve al carrito con un aviso (CA-1). Si no, crea una **sesión de Stripe Checkout en modo integrado** (ADR-05) en CHF y lleva al cliente a `/checkout`, donde una isla pequeña carga Stripe.js y monta el formulario de pago dentro de nuestra página.

**No hay tablas nuevas en esta feature.** Lo que se compra viaja en la propia sesión de Stripe: cada línea lleva en sus metadatos el identificador de la variante y de la promoción aplicada, y la sesión lleva el país, el packaging y el idioma. F-033 crea el pedido leyendo la sesión pagada, que es la fuente de verdad del dinero (constitución IV).

Al terminar, Stripe devuelve al cliente a una ruta nuestra que comprueba la sesión en el servidor: con el pago hecho, vacía el carrito y enseña la confirmación; si no, vuelve al carrito, que sigue intacto (CA-7, CA-8).

Sin claves de Stripe configuradas, el botón sigue como hoy («Pago disponible pronto»), así que el CI, los forks y un entorno sin configurar no fallan.

## Entornos y claves (CA-10, D-1, D-2)
| Entorno | Cuenta de Stripe | Claves |
|---|---|---|
| Local y CI | Entorno de pruebas (*sandbox*) «Sijou dev» | `.env.local` y secretos de GitHub |
| Preview (Vercel) | El mismo *sandbox* | Variables de Preview |
| Producción **hasta el lanzamiento** | *Sandbox* «Sijou pre-lanzamiento» (D-1) | Variables de Production |
| Producción desde F-072 | Cuenta real (*live*), con TWINT | Se cambian las tres variables y se redespliega |

Variables (todas opcionales en `src/env.ts`; si falta alguna, el pago queda desactivado):
- `STRIPE_SECRET_KEY`: clave **restringida** (`rk_…`), no la clave secreta completa (D-2). Permisos: escribir Checkout Sessions y reembolsos, leer PaymentIntents y eventos.
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`: clave pública, para Stripe.js.
- `STRIPE_WEBHOOK_SECRET`: firma del webhook (lo usa F-033).

Protecciones:
- **Fuera de producción, una clave *live* se rechaza al arrancar** (`VERCEL_ENV !== "production"` y clave `*_live_*` → error con el nombre de la variable). Así ni un preview ni un portátil pueden cobrar de verdad (CA-10).
- Las dos claves tienen que ser del mismo modo (las dos de prueba o las dos reales), o el arranque falla.
- Con claves de prueba, la página de pago enseña un aviso visible: «Modo de prueba: no se hace ningún cargo».
- Las claves se guardan en Vercel como variables **sensibles** y nunca en el repositorio (constitución VI). El trabajo `secrets` del CI ya busca claves subidas por error.

## Modelo de datos
Sin tablas ni migraciones.

### Lo que guarda la sesión de Stripe
- `line_items[]` con `price_data` (CHF, `unit_amount` = el precio que paga el cliente, con la promoción ya aplicada) y `product_data`: nombre del producto y variante en el idioma activo, y `metadata`: `variant`, `original` (precio sin promoción, en céntimos) y `promotion` (id, si hay).
- El packaging elegido es **una línea más**, con `metadata.kind = "packaging"` (F-016 D-1). Si es gratis, no va como línea (Stripe no admite importes 0 junto a otros en todos los métodos) y se anota en `metadata.packaging` de la sesión.
- Envío: `shipping_options` con una sola tarifa fija calculada por nosotros (`shipping_rate_data`, nombre de la zona; 0 si es gratis).
- `metadata` de la sesión: `locale`, `country`, `packaging` (id de la variante de packaging o vacío) y `cart` (huella del carrito, abajo).
- `client_reference_id`: la huella del carrito.

## Reglas (`src/domain/checkout/`, 100 % de ramas)
- **`checkoutProblems(view)`** → lista de motivos por los que no se puede pagar: carrito vacío, alguna línea `unavailable`, `soldOut`, `clamped` o con el precio cambiado, país sin elegir o al que no se envía, packaging retirado. Vacía = se puede pagar (CA-1).
- **`sessionParams(input)`** → el cuerpo de `checkout.sessions.create` a partir de las líneas reconciliadas, sus nombres, el packaging, el envío, el país, el idioma y las URLs. Función pura: es la que cubren las pruebas unitarias de la spec.
- **`cartFingerprint(cart, totals)`**: SHA-256 corto de líneas, cantidades, precios, país, packaging y total. Sirve para reutilizar una sesión abierta si el carrito no ha cambiado y para descartarla si ha cambiado (D-5).
- **`stripeLocale(locale)`**: `es`, `en` o `de`.
- **`returnOutcome(session)`** → `paid`, `processing` (pago asíncrono pendiente), `open` o `expired`, a partir de `status` y `payment_status` (CA-7, CA-8).
- **`stripeMode(secret, publishable, vercelEnv)`** → `off`, `test`, `live` o un error con su motivo (las protecciones de arriba).

## Servidor
- **`src/lib/stripe.ts`** (`server-only`): `stripeClient()` crea un `new Stripe(key, { apiVersion })` una vez por proceso, con la versión de la API **fijada en el código** (la última, `2026-09-30.endive`); `paymentsMode()`.
- **`src/lib/checkout.ts`**:
  - `prepareCheckout(locale)`: `readCart` → `reconcileCart` + `readShippingRules` (sin caché) + `offeredPackaging` → `checkoutProblems`.
  - `createCheckoutSession(locale)`: crea la sesión con `sessionParams` y una **clave de idempotencia** derivada de la huella (dos clics o dos pestañas con el mismo carrito reciben la misma sesión). No pasa `payment_method_types`: los métodos se gestionan en el panel de Stripe (CA-3, D-3). Etiqueta la sesión con `integration_identifier`.
  - `checkoutOutcome(sessionId)`: recupera la sesión y devuelve `returnOutcome` con el resumen (líneas, envío, total).
- **`src/lib/checkout-actions.ts`**: `startCheckout(formData)` (Server Action). Con problemas → guarda la cookie corregida y `redirect` al carrito con `?changed=1`, que enseña el aviso (CA-1). Sin problemas → crea la sesión, guarda su id en la cookie `checkout` (`httpOnly`, 30 min) y `redirect` a `/checkout`.

## Rutas, acciones y contratos
| Ruta | Qué hace |
|---|---|
| `/[locale]/checkout` (`/checkout`, `/kasse`, `/pago`) | Página de pago. Lee la cookie `checkout`; sin sesión abierta válida, vuelve al carrito. Renderiza el resumen del pedido en el servidor y la isla de Stripe. `noindex`. |
| `GET /api/checkout/return?session_id=…&locale=…` | A donde Stripe devuelve al cliente (`return_url`). Comprueba la sesión en el servidor. Pagada o en proceso: borra las cookies `cart`, `cart_count` y `checkout` (F-033 CA-9) y redirige a la confirmación. Abierta o caducada: redirige al carrito, intacto (CA-8). |
| `/[locale]/checkout/confirmation` (`/checkout/confirmation`, `/kasse/bestaetigung`, `/pago/confirmacion`) | Confirmación (CA-7). Lee la sesión por `session_id`: «pago confirmado» con el resumen, o «se está procesando». El número de pedido lo añade F-033 (D-7). `noindex`. |

- El carrito gana el aviso `?changed=1` («Tu carrito ha cambiado. Revísalo antes de pagar»), en una región `role="status"`.
- `src/app/robots.ts`: `/checkout` entra en las rutas bloqueadas (nota de F-025).
- El `session_id` de la confirmación no da acceso a nada más que al resumen de esa compra; no se muestran la dirección ni el email completos (se enmascara el email).

## Componentes de interfaz
- **`CheckoutButton`** (servidor): el `<form action={startCheckout}>` que sustituye al botón desactivado. Funciona sin JavaScript hasta llegar a `/checkout`.
- **`CheckoutPage`** (servidor): título, aviso de modo de prueba, resumen (líneas, packaging, envío, total), enlace «Volver al carrito» y el contenedor del pago.
- **`StripeCheckout`** (isla de cliente, ~1 kB propio): carga `https://js.stripe.com` **solo en esta página**, llama a `initEmbeddedCheckout` con el `client_secret` que le pasa el servidor y lo monta. Mientras carga hay un texto «Cargando el pago…»; si Stripe.js no carga, un mensaje con el enlace al carrito. Dentro de `<noscript>`: «El pago necesita JavaScript» (D-6).
- **`ConfirmationPage`** (servidor): estado, resumen y enlace a la tienda. Si está «procesando», la página se recarga sola cada 5 s con `<meta http-equiv="refresh">` (sin JavaScript), hasta 2 minutos.

## Textos
Espacio `Checkout` en es, en y de: títulos, aviso de modo de prueba, estados, errores y resumen. El formulario de Stripe usa `locale` de la sesión (CA-2).

## Dependencias nuevas
| Paquete | Para qué | Peso en el navegador |
|---|---|---|
| `stripe` (servidor) | SDK oficial: sesiones, firma de webhooks (F-033), reembolsos (F-043). | 0: solo servidor. |

Stripe.js se carga con una etiqueta `<script>` desde `js.stripe.com` (Stripe exige cargarlo desde su dominio; no se empaqueta). Es la **única librería de terceros en la parte pública** (constitución I): solo se descarga en `/checkout`, después de pintar la página. Se mide antes y después en Lighthouse CI.

## Decisiones (aprobadas el 14-12-2026)
- **D-1 (propuesta: producción usa un *sandbox* de Stripe hasta el lanzamiento):** los productos son de demostración y la web no está indexada. Así se prueba el recorrido completo en producción con tarjetas de prueba. Mientras tanto, la página de pago enseña el aviso de modo de prueba. El paso a claves reales es F-072 (CA-2). *Riesgo:* que alguien intente comprar de verdad antes del lanzamiento; no se le cobra, y el aviso lo dice. *Alternativa:* dejar el pago apagado en producción hasta F-072 y probar solo en local y en el CI.
- **D-2 (propuesta: clave restringida, no la clave secreta):** si la clave se filtra, solo sirve para lo que hace la tienda. *Alternativa:* `sk_…`, más simple de crear pero con acceso a toda la cuenta.
- **D-3 (propuesta: los métodos de pago se activan en el panel de Stripe, no en el código):** la sesión no fija `payment_method_types`. Tarjeta, Apple Pay y Google Pay vienen activos; TWINT lo activa la clienta en la cuenta real (N-02) y aparece solo, con CHF, Suiza y hasta 5000 CHF. *Alternativa:* lista fija en el código (hay que desplegar para cada cambio).
- **D-4 (propuesta: Stripe solo acepta la dirección del país elegido en el carrito):** `shipping_address_collection.allowed_countries` lleva **un solo país**, el del carrito, porque el envío ya se calculó para él. Para enviar a otro país, el cliente vuelve al carrito y lo cambia. *Alternativa:* aceptar todos los países con zona y recalcular el envío dentro de Stripe (`onShippingDetailsChange`), con más JavaScript y un endpoint nuevo.
- **D-5 (propuesta: una sesión por carrito, reutilizada mientras no cambie):** la clave de idempotencia es la huella del carrito. Dos pestañas con el mismo carrito comparten sesión y Stripe solo deja pagarla una vez; el caso de dos sesiones distintas lo resuelve F-033 con el stock. Las sesiones caducan a los 30 minutos (`expires_at`).
- **D-6 (propuesta: el paso de pago necesita JavaScript):** el formulario integrado de Stripe no funciona sin él (ADR-05). El carrito y el botón «Pagar» sí funcionan sin JavaScript. *Alternativa:* Checkout alojado en la página de Stripe para quien no tenga JavaScript; es un segundo recorrido que mantener y probar.
- **D-7 (propuesta: el número de pedido llega con F-033):** hasta que F-033 esté fusionada, la confirmación dice «Pago recibido» con el resumen y sin número. F-032 y F-033 se despliegan seguidas; el botón «Pagar» **no se enciende en producción** (las variables no se ponen) hasta que el webhook de F-033 esté en producción, para no cobrar sin crear el pedido.
- **D-8 (propuesta: lo que depende de cuentas de cliente se conecta en F-007):** hoy no hay cuentas, así que toda compra es de invitado (CA-6 primera parte). El email del cliente con sesión (CA-2) y la oferta de crear cuenta al terminar (CA-6 segunda parte) se conectan en F-007, y se anota en su spec.
- **D-9 (propuesta: empresa, IVA y teléfono como campos opcionales de Stripe):** tres `custom_fields` opcionales de texto: razón social, número de IVA/UID (CA-5) y teléfono (CA-4). Sin validación de formato del IVA (no hay Stripe Tax, ADR-05). *Alternativa:* `tax_id_collection` y `phone_number_collection` de Stripe: validan, pero el teléfono pasa a ser obligatorio y el IVA exige elegir el tipo de identificador.

## Comprobación de la constitución
- [x] **I. Lighthouse:** `/checkout` y la confirmación entran en Lighthouse CI en los 3 idiomas, con el carrito de dos líneas del calentamiento (F-030 D-6). Stripe.js se carga después del primer pintado y solo ahí. Si el iframe de Stripe baja alguna puntuación, el PR lo explica con la medición sin iframe (CA-9).
- [x] **II. Accesibilidad:** resumen y avisos en HTML semántico, región `role="status"` para los estados, foco al título al llegar. axe sobre todo lo que no es el iframe (CA-9).
- [x] **III. SEO e i18n:** páginas `noindex` y bloqueadas en `robots.txt`. Textos en `Checkout` (es, en, de). Rutas traducidas.
- [x] **IV. Integridad del dominio:** importes calculados en el servidor justo antes de crear la sesión; el navegador solo recibe el `client_secret`. El dinero solo pasa por Stripe. No se toca el stock (lo hace F-033).
- [x] **V. Pruebas:** abajo.
- [x] **VI. Seguridad y privacidad:** clave restringida, variables sensibles, protección contra claves reales fuera de producción. No se guardan datos de tarjeta ni datos personales en nuestra base de datos en esta feature. Cookie `checkout` `httpOnly`, `Secure`, `SameSite=Lax`.
- [x] **VII. Simplicidad:** sin tablas; una dependencia de servidor; una isla.
- [x] **IX. Servidor primero:** una sola isla (`StripeCheckout`), obligada porque el pago integrado es un iframe que monta Stripe.js.

## Pruebas
- **Unitarias (100 % de ramas de `src/domain/checkout/`):** `sessionParams` con promoción, pack, packaging de pago y gratis, envío gratis y de pago, cada idioma (CA-2, CA-4, CA-5); `checkoutProblems` en cada motivo (CA-1); `cartFingerprint` estable y sensible a cada cambio; `returnOutcome` en cada estado (CA-7, CA-8); `stripeMode` (CA-10: clave real fuera de producción, claves de modos distintos, sin claves).
- **Integración (Postgres real, Stripe sustituido por un doble en memoria):** `prepareCheckout` detecta precio cambiado, stock vendido y país bloqueado entre el carrito y el pago (CA-1); `createCheckoutSession` manda los importes del servidor aunque la cookie traiga otros.
- **E2E (móvil y escritorio, modo de prueba real de Stripe, axe fuera del iframe):** carrito → pagar con la tarjeta de prueba `4242…` → confirmación y carrito vacío (CA-2, CA-3, CA-7); salir del pago → carrito intacto (CA-8); cambiar el precio en el panel entre el carrito y «Pagar» → vuelta con aviso (CA-1); sin JavaScript, el botón «Pagar» lleva a `/checkout` y se ve el aviso (D-6); aviso de modo de prueba visible (CA-10). Los E2E de pago se saltan si no hay claves (forks).
- **CI:** secretos `STRIPE_SECRET_KEY` y `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` del *sandbox* de desarrollo.

## Riesgos y alternativas
- **Cobrar sin crear pedido** si F-032 se enciende antes que F-033. Mitigado con D-7: las variables de producción se ponen cuando el webhook ya está desplegado.
- **Clave real en un entorno de prueba:** mitigado con la comprobación al arrancar y su prueba unitaria.
- **Stripe.js y Lighthouse:** un script de terceros puede bajar Rendimiento y Buenas prácticas (cookies de terceros). Mitigado cargándolo tarde y solo en `/checkout`; se mide en el PR.
- **Precio que cambia con la sesión ya abierta:** la sesión guarda el precio de cuando se creó. Caduca a los 30 minutos y la huella la descarta si el cliente vuelve al carrito; F-033 guarda en el pedido lo que se pagó de verdad.
- **Cabeceras CSP (F-070):** cuando se añadan, tienen que permitir `js.stripe.com` y los iframes de Stripe. Se anota en F-070.
- **TWINT no se puede probar hasta tener la cuenta suiza real** (N-02): en el *sandbox* solo se comprueba con la cuenta en CH. Se verifica en F-072 CA-2.

## Notas de la implementación (14-12-2026)
- **Interruptor `PAYMENTS=on` (D-7):** además de las dos claves y del secreto del webhook, «Pagar» solo se enciende con `PAYMENTS=on`. Así las claves pueden estar puestas en un entorno antes de que el webhook de F-033 esté desplegado, sin que nadie pueda pagar.
- **Sin clave de idempotencia de Stripe por huella:** el plan proponía crear la sesión con una clave derivada de la huella del carrito. Se descartó: un carrito idéntico repetido después de pagar (o de caducar) devolvería la sesión antigua, ya cerrada. La sesión se reutiliza con la cookie `checkout` y la comprobación de la huella, que cubre el doble clic y la recarga.
- **Un solo *sandbox* por ahora:** el plan pedía un *sandbox* para desarrollo y otro para producción. Hoy hay uno («Entorno de prueba de Sijôu»), compartido por local, CI y producción. Cada sesión lleva `metadata.site` con el dominio que la creó y cada entorno ignora las de los demás. Se puede separar más adelante sin tocar el código.
- **Stripe Tax no se activa** (ADR-05: sin registro de IVA por debajo de 100 000 CHF). Los precios se cobran tal cual.
- **Claves:** Stripe no permite crear claves de API por su API. Las guarda quien tiene acceso al panel con `sh scripts/stripe-keys.sh test|live`, que las pide sin mostrarlas y las lleva a `.env.local`, GitHub Actions y Vercel. Ver [docs/payments.md](../../docs/payments.md).
- **Página de pago:** lee la cookie antes de nada, para que nunca se prerrenderice.
- **Lighthouse:** `/checkout` redirige al carrito sin una sesión abierta, así que no se puede medir en el CI como página suelta. Stripe.js solo se carga en esa página y después de pintarla; el resto de plantillas no cambia.
- **El E2E paga de verdad en el *sandbox*** (tarjeta `4242…`) rellenando el formulario de Stripe por sus etiquetas, como un cliente. Validado en escritorio, móvil Chrome y móvil Safari el 14-12-2026. Si Stripe cambia su formulario, estas pruebas lo dirán. Sin las claves, se saltan.
- **Safari en el CI:** el formulario de Stripe no carga en el WebKit de Playwright para Linux («Something went wrong»), así que el pago completo se salta ahí. Sí se paga en Chrome de escritorio y móvil (CI) y en WebKit en macOS (local). Antes de abrir la tienda (F-072) hay que hacer una compra de prueba en un iPhone real.
- **Vuelta al carrito con aviso (CA-1):** al volver de «Pagar» el carrito **no se corrige solo**: enseña qué ha cambiado línea a línea, y el siguiente «Pagar» desde esa página acepta los precios y cantidades nuevos (funciona también sin JavaScript). Un país o un packaging que ya no se ofrece nunca se acepta por el cliente: tiene que elegir otro. La primera versión guardaba las correcciones antes de volver y el cliente no llegaba a ver qué había cambiado.
- **Métodos de pago del *sandbox*:** Stripe traía activos Klarna, WeChat Pay, Amazon Pay, Link y otros. Se han apagado: quedan tarjeta, TWINT, Apple Pay y Google Pay (CA-3).
- **Páginas de pago y confirmación:** llaman a `connection()` antes de leer la hora o a Stripe, para que Next no intente prerrenderizarlas.
- **Pruebas en local:** con más de 2 *workers* de Playwright, las altas de productos de las pruebas agotan el grupo de 5 conexiones de Postgres y el servidor se queda colgado. Es anterior a esta feature y no pasa en el CI (1–2 *workers*). En local: `--workers=2`.
