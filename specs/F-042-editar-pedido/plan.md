# F-042 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (21-12-2026): el responsable pidió empezar con los pagos y seguir sin parar |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-040 (gestión de pedidos) ✅, F-045 (saldo) ✅ fases 1 y 2, F-043 (reembolsos) ✅ |

## Fases
- **Fase 1 (esta):** la edición que **no cobra**: cambiar la dirección, quitar unidades o líneas y sustituir o añadir productos, siempre que el pedido no salga más caro. El stock se recalcula en la transacción (CA-3), la diferencia a la baja se abona como saldo (CA-5) o, si la clienta de la UE lo pide, vuelve a la tarjeta, y cada edición queda en el pedido, en la auditoría y en un email (CA-6). Una edición que encarece el pedido se rechaza con un mensaje que lo dice.
- **Fase 2 (pagos, detallada abajo):** la edición que encarece el pedido (CA-4): el pago pendiente, su página de pago con Stripe, la pestaña «Pendientes de pago» del panel (F-040 CA-9), el botón «Pagar» de la cuenta (F-034 CA-12) y la reversión a los 7 días.

## Resumen técnico
Una **edición** es una sola petición desde la ficha del pedido: dirección nueva (opcional), unidades que se quitan de líneas que no se han enviado y productos que se añaden. La sustitución es quitar y añadir en la misma edición. El servidor la calcula en dos pasos que usan la misma función pura:
1. **Vista previa** (`POST /api/orders/:id/edits/preview`): no escribe nada; devuelve las líneas, el envío, el total nuevo y la diferencia, con los errores por campo.
2. **Confirmar** (`POST /api/orders/:id/edits`): en una transacción, bloquea el pedido, vuelve a calcular (el stock o los precios pueden haber cambiado), mueve el stock, reescribe las líneas y los totales, liquida la diferencia y guarda la edición, la auditoría y el email.

El cálculo vive en `src/domain/orders/edits.ts` (puro, 100 % de ramas) y la escritura en `src/lib/order-edits.ts`, con el patrón de `refunds.ts` y `exchanges.ts`.

## Modelo de datos
Array `edits` en `orders` (tabla `orders_edits`, solo lectura en el panel, como `refunds`):

| Campo | Tipo | Notas |
|---|---|---|
| `requestId` | text, único | Idempotencia: el formulario lo genera; repetir la petición no edita dos veces |
| `address` | json | Antes y después, solo si cambió |
| `removed` | json | `[{lineId, name, sku, quantity, amount}]` |
| `added` | json | `[{variantId, name, sku, quantity, unitPrice}]` |
| `shippingBefore`, `shippingAfter` | number | Rappen |
| `totalBefore`, `totalAfter` | number | Rappen |
| `difference` | number | `totalAfter − totalBefore`; en la fase 1, ≤ 0 |
| `settlement` | select | `none` (sin diferencia), `credit` (saldo), `card` (tarjeta, CA-5 UE); en la fase 2 se añade `payment` |
| `stripeRefundId` | text | Solo con `card` |
| `createdAt`, `createdBy` | date, text | Fecha y email de la administradora |

Las líneas del pedido se reescriben: una línea de la que se quitan unidades baja su `quantity`; si llega a 0, se borra (la edición guarda su nombre, SKU e importe). Un producto añadido es una línea nueva `allocated`. `subtotal`, `shipping` y `total` se recalculan; `credit`, `refunded` y `discount` no cambian.

## Decisiones
- **D-1. Qué se puede editar (CA-1).** Estados `paid`, `preparing` y `reserved`, y solo líneas `allocated` (las que no se han enviado ni reembolsado). Se rechaza también un pedido con un cambio abierto (F-043) o con un reembolso parcial de esas líneas (`refundedQuantity > 0`): mezclar los dos libros no compensa el riesgo y la administradora puede terminar el cambio o reembolsar en su lugar. Quitar todas las líneas de producto no es una edición: es un reembolso (F-043), y el formulario lo dice.
- **D-2. Precio de lo que se quita y de lo que se añade.** Lo quitado vale lo que se pagó por ello: `unitPrice × unidades`, igual que en un reembolso (F-043 `planRefund`). Lo añadido se cobra al precio de hoy de la variante, con el descuento de producto vigente y sin promociones de carrito ni códigos (las promociones se calcularon sobre el carrito original y no se recalculan). Los packs se añaden como en la tienda: se venden por componentes (`packs.sell`). Las unidades «en oferta» (F-014) no se añaden desde aquí.
- **D-3. Envío (CA-2).** Se vuelve a cotizar con `quoteShipping` sobre el país nuevo (o el mismo) y el subtotal de productos nuevo, con las reglas de hoy (`readShippingRules`, sin caché): si el país no está en ninguna zona o está bloqueado, la edición se rechaza. La diferencia de envío entra en la diferencia del pedido y la vista previa la enseña aparte. El packaging no cambia: se vendió con el pedido y sigue con él.
- **D-4. Stock (CA-3).** En la misma transacción, primero se devuelve lo que se quita (`returnToLots`, movimientos `return` con referencia al pedido, a los lotes de donde salió) y después se vende lo que se añade (`packs.sell`, FEFO, movimientos `sale` con referencia al pedido), por variante en orden para evitar bloqueos cruzados. Si algo añadido no tiene stock, se rechaza toda la edición con el producto que falta («Si el producto que se añade no tiene stock, no se permite añadirlo»). Después de confirmar, se recalcula la disponibilidad de los productos tocados (`expireProductStock`).
- **D-5. Diferencia a la baja (CA-5).** Por defecto, `addMovement` con motivo `orderEdit` al email del pedido, en la misma transacción; un invitado recibe el saldo en su email y lo ve al crear la cuenta (F-045 D-2). Si la administradora marca «Devolver a la tarjeta (desistimiento UE, a petición del cliente)», la diferencia se reembolsa por Stripe con la clave de idempotencia de la edición, dentro de la transacción (si Stripe la rechaza, no se edita nada), como mucho lo que cobró Stripe y aún no se ha devuelto; la parte que se pagó con saldo vuelve siempre como saldo (`splitRefund`, F-045 D-14). La devolución a la tarjeta cuenta en `refunded` del pedido. Como el `total` baja con la edición, el reparto de un reembolso posterior entre tarjeta y saldo (F-045 D-14) cuenta lo que cobró Stripe de verdad: `total − credit` más lo abonado como saldo en ediciones.
- **D-6. Diferencia al alza en la fase 1.** Se rechaza con «Esta edición encarece el pedido en X CHF. Cobrar la diferencia llega con los pagos pendientes». Una diferencia de 0 no liquida nada.
- **D-7. Registro (CA-6).** La edición queda en `orders_edits`, que la ficha del pedido enseña en su historial. Además se escribe una fila en `audit_log` (entidad `orders`, acción `update`, cambios: dirección, líneas, envío y total antes y después), porque las escrituras SQL del pedido no pasan por los *hooks* de Payload. Esto exige añadir `orders` a las entidades auditadas.
- **D-8. Email (CA-6).** Plantilla nueva `order-edited` en los tres idiomas, a la clienta, por la bandeja de salida en la misma transacción: qué cambió, las líneas y el total nuevos, y cómo se liquidó la diferencia (saldo a favor, tarjeta o nada). Lleva el enlace a «Mis pedidos». La clave de la bandeja es la edición, así que no se repite.
- **D-9. Panel.** Bloque «Editar el pedido» en la ficha (`EditPanel.tsx`, junto a `RefundPanel`), en español: dirección precargada, cantidad por línea editable a la baja, «Añadir producto» por SKU con su cantidad, botón «Calcular» (vista previa: envío antes y después, total antes y después, diferencia y cómo se liquida) y «Confirmar edición». Solo aparece si el pedido se puede editar (D-1).

## Fase 2: pagos pendientes (CA-4)
Aprobada por delegación el 21-12-2026: el responsable pidió seguir con los pagos sin parar.

### Modelo de datos
Colección `order-payments` (tabla `order_payments`), de solo lectura en el panel, con el nombre **«Pendientes de pago»** en el grupo de pedidos. Es la pestaña de F-040 CA-9: no es un pedido y no sale en la lista de pedidos.

| Campo | Tipo | Notas |
|---|---|---|
| `order` | relación | El pedido editado |
| `edit` | text | `requestId` de la edición |
| `email` | email | El del pedido, para la cuenta y los avisos |
| `amount` | number | Rappen que faltan por pagar con Stripe (≥ 50) |
| `creditUsed` | number | Rappen que la edición tomó del saldo |
| `status` | select | `pending`, `paid`, `expired` (revertida), `stuck` (no se pudo revertir: lo resuelve la administradora), `closed` (la administradora lo dio por cerrado sin cobrar) |
| `token` | text, único, oculto | 32 bytes aleatorios en base64url; es el enlace de pago |
| `expiresAt` | date | 7 días después de la edición |
| `stripeSessionId`, `stripePaymentIntentId` | text | La última sesión abierta y el pago cobrado |
| `snapshot` | json, oculto | El pedido antes de la edición (dirección, zona, totales y las filas de las líneas tocadas) y los ids de las líneas añadidas: lo que necesita la reversión |
| `paidAt`, `revertedAt` | date | |

### Decisiones
- **D-10. Liquidar una diferencia al alza.** Primero el saldo de la clienta (`availableCredit` del email del pedido), con un movimiento negativo `orderEdit` en la misma transacción. Si lo que falta es menos de 0,50 CHF (el mínimo de Stripe), no se cobra: queda como `waived` en la edición. Si falta 0,50 CHF o más, se crea el pago pendiente y el email de la edición (`order-edited`) lleva el importe, la fecha límite y el botón «Pagar». La edición guarda `creditUsed`, `due` y `waived`, y su `settlement` es `payment` (pago pendiente) o `paidWithCredit` (pagada entera con saldo, o el resto perdonado). La diferencia del formulario sigue confirmándose con `expectedDifference`.
- **D-11. Qué bloquea un pago pendiente.** Mientras un pedido tenga un pago `pending` o `stuck`, no admite envíos (`planShipment`), reembolsos, cambios ni otra edición. Cada uno lo dice con un mensaje propio.
- **D-12. Página de pago `/[locale]/pay/[token]`.** Pública y sin cuenta (un invitado también paga). No se indexa ni se guarda en caché. Con el pago pendiente y sin caducar, abre una sesión de Stripe embebida (o reutiliza la abierta) por el importe, con una sola línea («Diferencia del pedido SJ-…») y `metadata.kind = "orderEdit"`, `payment` y `site`. La sesión caduca a la vez que el enlace (o en 24 h, lo que llegue antes). Si ya está pagado, caducado o el token no existe, enseña ese estado sin abrir nada. La vuelta de Stripe es la misma página con `?done=1`, que dice que el pago se está confirmando sin abrir otra sesión; lo mismo si la última sesión ya está pagada y el webhook aún no ha llegado (F-070 P-1). Los textos están en los tres idiomas.
- **D-13. Webhook.** Antes de `orderDraft`, una sesión con `metadata.kind = "orderEdit"` va por su propia rama: con el evento registrado (idempotente) y el pago bloqueado, lo marca `paid` con el payment intent. Si el pago ya se había revertido o cerrado, o es un segundo pago del mismo enlace, el dinero de esa sesión se devuelve entero por Stripe (clave por sesión) y se avisa a la administradora; el evento solo se anota tras el reembolso, para que el reintento de Stripe lo repita si falló (F-070 P-1, P-2). Un pago fallido diferido no cambia nada.
- **D-14. Reversión a los 7 días.** El cron de la bandeja de salida (cada 10 minutos) revierte los pagos `pending` caducados, uno por transacción: devuelve al stock lo añadido (`returnToLots`), vuelve a vender lo quitado (`sell`), restaura las líneas, la dirección y los totales desde `snapshot`, devuelve el saldo usado (movimiento positivo `orderEdit`), caduca la sesión de Stripe abierta y marca la edición como revertida. Avisa a la clienta (email `order-payment-expired`) y a la administradora (alerta). Si lo quitado ya no tiene stock, no revierte nada: el pago pasa a `stuck` y la alerta pide resolverlo a mano. La administradora puede anular un pago `stuck` desde la ficha del pedido («Dar por cerrado»), sin cobrarlo.
- **D-15. Cuenta (F-034 CA-12).** «Mis pedidos» enseña los pagos `pending` del email de la clienta, con el importe, la fecha límite y un botón «Pagar» que lleva a la página de pago. El detalle del pedido lo enseña también.
- **D-16. Reembolsos después de una diferencia pagada.** `refundParts` deja de contar como cobrado por la tarjeta del pedido lo que la edición sumó al total (`creditUsed + due + waived`) y suma `creditUsed` al saldo que se puede devolver. Lo pagado en un pago de diferencia está en otro payment intent: en esta fase no se reembolsa desde el panel, y un reembolso que lo necesitaría se rechaza diciéndolo. Queda como fase 3 si hace falta.
- **D-17. Emails.** El de la edición (`order-edited`) dice lo que se tomó del saldo y, con un pago pendiente, el importe, la fecha límite y el botón «Pagar». `order-payment-expired` avisa de que la edición se ha deshecho y de que el saldo usado ha vuelto. En los tres idiomas.

### Pruebas de la fase 2
- Unitarias: liquidación al alza (saldo que cubre todo, parte o nada; menos de 0,50 CHF perdonado), caducidad del enlace, `refundParts` con una edición al alza, bloqueos.
- Integración: una edición al alza crea el pago pendiente y toma el saldo; el envío y el reembolso se rechazan mientras está pendiente; el webhook lo marca pagado una sola vez; a los 7 días se revierte con el stock, las líneas y el saldo; si lo quitado no tiene stock, queda `stuck` sin cambiar nada.
- E2E: la página de pago con un token desconocido, la página de un pago pendiente de la semilla con su importe (axe), la pestaña «Pendientes de pago» del panel y el botón «Pagar» de la cuenta.

## Constitución
- Stock y dinero solo en transacciones, con sus movimientos (`stock_movements`, `credit_movements`); el reembolso a la tarjeta, con idempotencia y dentro de la transacción. Nada se calcula en el navegador: la vista previa es del servidor y se recalcula al confirmar. Panel en español; el email, en los tres idiomas; ningún texto público fijo en el código.
- Sin librerías nuevas ni JavaScript nuevo en la parte pública.

## Pruebas
- Unitarias (100 % de ramas en `src/domain/orders/edits.ts`): validación (estados, líneas enviadas, cantidades, SKU desconocido, quitar todo), precios de lo quitado y lo añadido, envío con país nuevo, bloqueado o que pasa el umbral de envío gratis, diferencia y su liquidación (saldo, tarjeta con tope, parte pagada con saldo).
- Integración: quitar una línea devuelve el stock a su lote y abona el saldo; sustituir un producto deja los movimientos `return` y `sale` correctos; añadir sin stock no cambia nada; la misma petición dos veces edita una vez; la devolución a la tarjeta pide a Stripe el importe correcto.
- E2E (sobre el pedido pagado de la semilla, `SJ-0000-000003`): la administradora cambia la dirección → «Calcular» enseña la diferencia → confirma → la edición aparece en el historial (axe); un campo obligatorio vacío se rechaza junto al campo; un pedido enviado no enseña el formulario; los endpoints están cerrados sin sesión. La prueba va y vuelve entre dos ciudades para poder repetirse sobre la misma base de datos; quitar unidades, el stock y el saldo se prueban en integración, porque cada ejecución consumiría el pedido de la semilla.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Dos ediciones o una edición y un envío a la vez | `SELECT … FOR UPDATE` del pedido en cada escritura, como en `refunds.ts` |
| Precio o stock distintos entre vista previa y confirmación | Se recalcula al confirmar; si la diferencia cambió, se rechaza y el panel enseña la nueva |
| Devolver stock a un lote caducado | `returnToLots` ya trata ese caso (F-043) |
