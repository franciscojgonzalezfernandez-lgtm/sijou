# F-033 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (14-12-2026). D-1…D-8 aprobadas el 14-12-2026 |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-033-webhook-pedido` |
| Depende de | F-032 (plan en este mismo PR), F-013 ✅, F-015 ✅, F-016 ✅; **F-006 fusionada** (PR #87) para CA-6; F-060 para CA-5b (D-6) |

## Resumen técnico
Stripe llama a `POST /api/webhooks/stripe` cuando un pago se confirma. El endpoint **verifica la firma** con el cuerpo sin tocar (CA-1), y dentro de **una sola transacción de Postgres**:

1. apunta el `event.id` en `stripe_events` (clave primaria). Si ya estaba, responde 200 y no hace nada (CA-2);
2. lee de Stripe la sesión con sus líneas (lo que se pagó de verdad);
3. crea el pedido `Pagado` con su número correlativo, sus líneas, la dirección, el packaging y el envío (CA-3);
4. descuenta el stock de cada línea con `sell()` (FEFO, packs incluidos, F-013 y F-015), que deja sus movimientos con la referencia al pedido (CA-4);
5. si a una línea le falta stock, la marca como **reembolsada** y sigue con las demás (CA-5);
6. encola los emails (CA-6) con `enqueueEmail` de F-006 en la misma transacción.

Después del commit, y fuera de la transacción: pide el reembolso parcial a Stripe si hubo líneas sin stock, y caduca la caché de stock de los productos vendidos.

Si algo falla, la transacción se deshace entera (incluido el `event.id`), el endpoint responde 500 y Stripe lo reintenta (CA-8).

## Modelo de datos
Una migración (`add_orders`).

### `stripe_events` (tabla sin panel)
| Campo | Tipo | |
|---|---|---|
| `id` | text, PK | `evt_…` (CA-2, ADR-06) |
| `type` | text | |
| `received_at` | timestamptz | |

Se borran los de más de 90 días en la tarea diaria que ya existe para los emails (Stripe reintenta como mucho 3 días).

### `order_counters` (tabla sin panel)
`year` (PK) y `last`. El número se saca con `INSERT … ON CONFLICT (year) DO UPDATE SET last = order_counters.last + 1 RETURNING last` **dentro de la transacción del pedido**: correlativo y sin huecos, porque si la transacción falla el contador también vuelve atrás. Formato `SJ-2027-000123` (aprobado en la spec), con el año de la zona horaria `Europe/Zurich`.

### Colección `orders` («Pedidos», grupo Ventas; solo lectura en el panel hasta F-040)
| Campo | Tipo | |
|---|---|---|
| `number` | text, único | `SJ-AAAA-NNNNNN` |
| `status` | select | `paid`, `cancelled` (F-040 añade el resto) |
| `email`, `locale` | text, select | |
| `subtotal`, `discount`, `packagingAmount`, `shipping`, `total`, `refunded` | number (céntimos) | Lo cobrado por Stripe; `refunded` = lo devuelto por falta de stock |
| `currency` | text | `CHF` |
| `shippingName`, `shippingAddress` (grupo: línea 1, línea 2, código postal, ciudad, provincia, país), `phone` | | CA-3 |
| `company`, `vatId` | text | F-032 CA-5 |
| `shippingZone` | text | Nombre de la zona cobrada |
| `stripeSessionId` | text, **único** | Segunda barrera contra duplicados |
| `stripePaymentIntentId` | text, indexado | Para reembolsos (F-043) |
| `lines` (array) | | Abajo |

Línea: `variant` (relación, puede quedar vacía si se borra la variante), `sku`, `name`, `detail` (variante) — **copias del momento de la compra**; `kind` (`product`, `pack`, `packaging`), `quantity`, `unitPrice`, `originalPrice`, `promotion` (relación) y `promotionName` (copia), `status` (`allocated` o `refunded`) y `refundedAmount`.

Acceso: los administradores leen; nadie crea, edita ni borra desde el panel (lo hace el webhook con `overrideAccess`). La auditoría (F-018) registra la creación.

`stock_movements.ref_id` de cada venta lleva el id del pedido (el campo ya existe, F-013).

## Reglas (`src/domain/orders/`, 100 % de ramas)
- **`orderNumber(year, sequence)`** → `SJ-2027-000123`.
- **`shouldFulfil(event)`** → `fulfil` para `checkout.session.completed` con `payment_status` distinto de `unpaid` y para `checkout.session.async_payment_succeeded`; `fail` para `async_payment_failed`; `ignore` para lo demás (CA-3, CA-7).
- **`orderDraft(session, lineItems)`** → el pedido y sus líneas a partir de la sesión de Stripe y los metadatos que puso F-032 (`variant`, `original`, `promotion`, `kind`). Devuelve un error con su motivo si la sesión no es nuestra o le faltan metadatos.
- **`allocate(lines, results)`** → reparte las líneas entre asignadas y reembolsadas según el resultado de `sell()` de cada una, y calcula el **importe a devolver**: el de las líneas sin stock; si no queda ninguna línea de producto, también el envío y el packaging, y el pedido nace `cancelled` (D-3). Es el reparto que la spec pide cubrir al 100 %.
- **`splitReservations(lines)`**: hoy devuelve siempre un solo pedido; el segundo (reserva) lo añade F-060 (D-6). La función y su prueba quedan como punto de enganche.

## Servidor
- **`src/lib/orders.ts`**:
  - `handleStripeEvent(payload, event)`: lo descrito en el resumen. Las líneas se venden **en orden de id de variante** para que dos pagos simultáneos bloqueen los lotes en el mismo orden y no haya interbloqueos. Cada `sell()` corre en su *savepoint*: una línea sin stock no deshace las demás.
  - `refundShortage(order)`: después del commit, `refunds.create` con el importe de `allocate`, `reason: "requested_by_customer"`, metadatos del pedido y **clave de idempotencia** `order-<id>-shortage`. Si Stripe falla, `reportAlert("stripe-webhook")` y el pedido queda con `refundPending` para repetirlo desde el panel (F-043); no se responde 500, porque el pedido ya existe.
  - `orderBySession(sessionId)`: para la página de confirmación.
- **`src/app/(frontend)/api/webhooks/stripe/route.ts`**: lee `request.text()`, `webhooks.constructEvent` con `STRIPE_WEBHOOK_SECRET`. Sin firma o con firma mala → 400 (CA-1). Sin secreto configurado → 503. Tolerancia de 5 minutos (la del SDK) contra reenvíos antiguos. `maxDuration` 30 s; el trabajo real tarda mucho menos de 10 s (CA-8) y se mide con una métrica.
- **Página de confirmación de F-032:** enseña el número de pedido con `orderBySession`. Si el webhook aún no ha llegado, sigue en «procesando» y se recarga sola (caso límite de la spec, F-032 D-7).
- **Carrito (CA-9):** lo vacía la ruta de retorno de F-032 al comprobar que la sesión está pagada. El webhook no puede tocar las cookies del cliente.
- **Emails (CA-6):** dos plantillas nuevas en `src/emails/`, con sus textos en es, en y de y su migración del enumerado de plantillas (F-006): `order-confirmation` (al cliente, en el idioma del pedido: número, líneas, lo reembolsado por falta de stock, totales y dirección) y `order-new-admin` (a `contactEmail` de Configuración, en español). Claves `order-confirmation:<id>` y `order-new-admin:<id>`.
- **Aviso de artículo agotado (CA-5):** va **dentro del email de confirmación** (D-4), con el importe devuelto y, si el producto se puede reservar, la frase y el enlace a su ficha (la reserva en sí es F-060).
- **Alertas:** cualquier 500 del webhook llama a `reportAlert("stripe-webhook")` (F-005). Métricas: `orders.created`, `orders.shortage_lines`, `webhook.duration`.

## Stripe: configuración
- Un **destino de eventos** por entorno, apuntando a `https://<dominio>/api/webhooks/stripe`, con solo estos eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`. Cada destino tiene su secreto de firma (`STRIPE_WEBHOOK_SECRET` de ese entorno).
- Local y CI: `stripe listen --forward-to localhost:3100/api/webhooks/stripe` (constitución V).
- Previews: sin destino propio (la URL cambia en cada PR, y además están en pausa). Los previews prueban el pago hasta la confirmación «procesando»; el webhook se prueba en local, en el CI y en producción con el *sandbox*.

## Componentes de interfaz
- Panel: lista de **Pedidos** (número, fecha, cliente, total, estado) y detalle de solo lectura con las líneas y su estado. En español.
- Tienda: el número de pedido en la confirmación.

## Dependencias nuevas
Ninguna (el SDK `stripe` llega con F-032).

## Decisiones (aprobadas el 14-12-2026)
- **D-1 (propuesta: el pedido se construye desde la sesión de Stripe, no desde el carrito):** lo que cuenta es lo que el cliente pagó. Los metadatos de cada línea dicen qué variante y qué promoción era. *Alternativa:* guardar un borrador del pedido en nuestra base de datos al abrir el pago (una escritura por cada clic en «Pagar», y hay que limpiar los que no se pagan).
- **D-2 (propuesta: el `event.id` se apunta en la misma transacción que el pedido):** o quedan los dos, o ninguno. Si el proceso se corta a medias, Stripe reintenta y no hay ni pedido duplicado ni evento «gastado» sin pedido. El `stripeSessionId` único cubre el caso de dos eventos distintos para la misma sesión (`completed` y `async_payment_succeeded`).
- **D-3 (propuesta: si no queda stock de ninguna línea, se devuelve todo y el pedido nace cancelado):** se guarda el pedido `cancelled` con sus líneas reembolsadas, para que quede rastro y el cliente reciba su email. Si queda al menos una línea, el envío y el packaging **no** se devuelven. *Alternativa:* no crear pedido y solo reembolsar (sin rastro en el panel).
- **D-4 (propuesta: el aviso de «agotado» va en el email de confirmación):** un solo email que dice qué llega, qué no y cuánto se ha devuelto. *Alternativa:* un segundo email aparte.
- **D-5 (propuesta: el reembolso por falta de stock se pide después del commit):** una llamada a Stripe dentro de la transacción alargaría los bloqueos de los lotes y, si la transacción fallara después, el dinero ya estaría devuelto. Con la clave de idempotencia, repetirlo no devuelve dos veces. *Riesgo:* si Stripe falla en ese momento, queda `refundPending` y una alerta.
- **D-6 (propuesta: CA-5b, el pedido de reserva, se hace en F-060):** hoy ningún producto se puede reservar, así que no puede llegar un carrito mixto. Se deja `splitReservations` como punto de enganche y se anota en la spec de F-060.
- **D-7 (propuesta: `async_payment_failed` solo avisa):** el pedido no existe hasta que el pago está hecho, así que un pago asíncrono fallido no tiene nada que cancelar (CA-7, primera rama). Se registra y no hace más. La segunda rama de CA-7 (cancelar un pedido ya creado) no puede darse con este diseño.
- **D-8 (propuesta: los pedidos de prueba de producción se borran en F-072):** mientras producción use el *sandbox* (F-032 D-1) se crearán pedidos de prueba y se descontará stock de demostración. F-072 CA-6 ya pide borrar los datos de prueba; se añade a su lista: pedidos, contador de pedidos (vuelve a 0) y `stripe_events`.

## Comprobación de la constitución
- [x] **I. Lighthouse:** sin cambios en plantillas públicas, salvo una línea en la confirmación.
- [x] **II. Accesibilidad:** el detalle del pedido en el panel usa los componentes de Payload; axe en el E2E.
- [x] **III. SEO e i18n:** emails en el idioma del pedido; panel en español; nada escrito en el código.
- [x] **IV. Integridad del dominio:** stock solo en la transacción y con sus movimientos; webhook idempotente y con firma verificada; el dinero se devuelve solo por Stripe; los importes del pedido son los de Stripe.
- [x] **V. Pruebas:** abajo.
- [x] **VI. Seguridad y privacidad:** el endpoint no confía en nada sin firma; el secreto es una variable sensible. Datos personales mínimos: nombre, dirección, email y teléfono opcional, los necesarios para enviar. Sin datos de tarjeta.
- [x] **VII. Simplicidad:** dos tablas pequeñas y una colección; reutiliza `sell()`, `enqueueEmail` y `reportAlert`.
- [x] **IX. Servidor primero:** sin JavaScript nuevo en el navegador.

## Pruebas
- **Unitarias (100 % de ramas de `src/domain/orders/`):** `allocate` (todo asignado, una línea sin stock, todas sin stock, pack sin stock de un componente, packaging), `shouldFulfil` por tipo de evento y `payment_status`, `orderDraft` (metadatos que faltan, packaging gratis, promoción), `orderNumber`, `splitReservations`.
- **Integración (Postgres real, eventos firmados con `generateTestHeaderString` del SDK):** firma mala → 400 y nada escrito (CA-1); el mismo evento dos veces → un pedido (CA-2); `completed` y `async_payment_succeeded` de la misma sesión → un pedido (D-2); pedido con sus líneas, totales y movimientos con `ref_id` (CA-3, CA-4); un pack descuenta sus componentes (CA-4); **dos pagos simultáneos por la última unidad** → un pedido con la línea asignada y otro con la línea reembolsada y el importe correcto (CA-5); emails encolados una sola vez (CA-6); `completed` con `unpaid` no crea pedido, `async_payment_failed` tampoco (CA-7); un fallo a mitad deshace todo, responde 500 y el reintento funciona (CA-8); números correlativos sin huecos tras un fallo.
- **E2E (con `stripe listen` reenviando el webhook, como pide la spec):** compra completa de un producto y un pack con la tarjeta de prueba → confirmación con número de pedido, carrito vacío (CA-9), pedido en el panel, stock descontado en la ficha y email capturado en el panel (CA-6). En el CI, `stripe listen` corre con la clave del *sandbox* de desarrollo.

## Riesgos y alternativas
- **Webhook caído o mal configurado → pagos sin pedido.** Mitigado: Stripe reintenta 3 días, cada fallo dispara una alerta, y F-032 no enciende el pago en un entorno sin `STRIPE_WEBHOOK_SECRET`.
- **Interbloqueo entre pagos simultáneos:** mitigado con el orden fijo de bloqueo y su prueba de integración.
- **Reembolso que falla tras el commit:** queda marcado y con alerta (D-5).
- **Versión de la API del webhook distinta de la del SDK:** el destino de eventos se crea con la misma versión fijada en `src/lib/stripe.ts`.
- **F-006 sin fusionar:** F-033 se implementa sobre `main` con F-006 dentro. Si se retrasa, CA-6 no se puede cumplir.
- **Cuentas de cliente (F-007):** el pedido guarda `email`; `customer` se añade cuando existan las cuentas.

## Notas de la implementación (14-12-2026)
- **Escritura con SQL, no con la API de Payload.** El pedido, sus líneas, el evento y el contador se escriben con SQL dentro de la transacción del stock, igual que los movimientos (F-013) y los emails (F-006). Por eso la colección **Pedidos** es de solo lectura también para la API, y la creación **no pasa por el registro de auditoría** (F-018): el propio pedido, con su sesión de Stripe y sus movimientos de stock, es el rastro. F-040 añadirá la auditoría de los cambios de estado.
- **Campos de la colección:** la dirección va en campos sueltos (`addressLine1`, `postalCode`…) y la variante y la promoción se guardan como id numérico más su copia (`sku`, `promotionName`), sin relación, para que borrar una variante no toque un pedido. El tipo de línea es `product` o `packaging`; un pack es una línea `product` (su variante ya dice que es un pack).
- **Estado del reembolso:** en vez de un `refundPending` booleano, `refundStatus` (`none`, `pending`, `done`). Si el proceso se corta entre el commit y el reembolso, el reintento de Stripe lo termina (la clave de idempotencia evita devolver dos veces).
- **Stripe se consulta antes de abrir la transacción**, no dentro: la sesión y sus líneas se leen primero, y la transacción solo toca Postgres. Así los lotes están bloqueados el mínimo tiempo.
- **Dos eventos de la misma sesión a la vez** (`completed` y `async_payment_succeeded`): se ordenan con un bloqueo consultivo de Postgres por sesión, además del índice único de `stripeSessionId`.
- **Un solo *sandbox* para local, CI y producción (por ahora):** cada sesión lleva `metadata.site` con el dominio que la creó, y el webhook ignora las sesiones de otro entorno. Cuando haya un *sandbox* por entorno seguirá funcionando igual.
- **Sesión pagada que no se puede convertir en pedido** (sin metadatos, importes que no cuadran): alerta `stripe-webhook` y respuesta 200, porque reintentar no lo arregla. Queda para revisión manual en Stripe.
- **Packaging:** solo se descuenta si se envía al menos un producto. Si el pedido nace cancelado, el packaging no sale del almacén.
- **Aviso a la tienda:** va a los «emails de avisos» de Configuración y, si no hay, al email de contacto. Sin ninguno de los dos, no se envía.
- **E2E sin `stripe listen`:** la prueba paga de verdad en el *sandbox* y después entrega ella misma el evento `checkout.session.completed` **firmado** con el secreto del entorno (dos veces, para comprobar la idempotencia). El servidor lee la sesión real de Stripe. Es lo mismo que haría `stripe listen`, sin instalar la CLI en el CI. En local, `stripe listen` sigue sirviendo para probar a mano.
- **Métricas:** no se añaden `orders.created` ni `webhook.duration` (el proyecto no tiene aún métricas propias); los fallos se ven en las alertas y en los registros.
- **Limpieza:** los `stripe_events` de más de 90 días se borran en la tarea de los emails (`/api/email/process`).
