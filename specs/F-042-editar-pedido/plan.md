# F-042 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (21-12-2026): el responsable pidió empezar con los pagos y seguir sin parar |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-040 (gestión de pedidos) ✅, F-045 (saldo) ✅ fases 1 y 2, F-043 (reembolsos) ✅ |

## Fases
- **Fase 1 (esta):** la edición que **no cobra**: cambiar la dirección, quitar unidades o líneas y sustituir o añadir productos, siempre que el pedido no salga más caro. El stock se recalcula en la transacción (CA-3), la diferencia a la baja se abona como saldo (CA-5) o, si la clienta de la UE lo pide, vuelve a la tarjeta, y cada edición queda en el pedido, en la auditoría y en un email (CA-6). Una edición que encarece el pedido se rechaza con un mensaje que lo dice.
- **Fase 2 (pagos):** la edición que encarece el pedido (CA-4): el pago pendiente, su página de pago con Stripe, la pestaña «Pendientes de pago» del panel (F-040 CA-9), el botón «Pagar» de la cuenta (F-034 CA-12) y la reversión a los 7 días.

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

## Fase 2 (resumen; se detalla al empezarla)
- Un pago pendiente es una fila de una tabla propia (`order_payments`: pedido, edición, importe, saldo aplicado, estado `pending`/`paid`/`expired`, token, caducidad), no un pedido: no entra en la lista de pedidos, sino en la pestaña «Pendientes de pago» (CA-4, F-040 CA-9).
- El saldo de la clienta se descuenta primero al crear el pago (movimiento `purchase`); el resto se paga desde `/pay/[token]`, que abre una sesión de Stripe al momento (una sesión de Stripe dura como mucho 24 h, el enlace 7 días). El webhook distingue estas sesiones por `metadata.kind = "orderEdit"` antes de `orderDraft`, de forma idempotente.
- El pedido no se puede enviar mientras tenga un pago pendiente (`planShipment`). A los 7 días, el cron de la bandeja de salida revierte la edición en una transacción (stock y saldo incluidos) y avisa a la clienta y a la administradora; si el stock quitado ya no se puede recuperar, no revierte nada y avisa para resolverlo a mano.
- Las diferencias por debajo de 0,50 CHF (el mínimo de Stripe) no se cobran.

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
