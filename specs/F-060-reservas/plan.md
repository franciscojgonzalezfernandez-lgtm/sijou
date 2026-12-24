# F-060 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por el responsable (24-12-2026), con las decisiones 1 y 2 |
| Spec | [spec.md](./spec.md) |
| Depende de | F-033 (webhook y pedidos), F-013 (stock), F-043 y F-045 (reembolsos y saldo), F-063 (avisos) |

## Fases (un PR cada una)
- **Fase 1. Cola y asignación.** Reglas puras, migración y asignación al subir el stock (CA-9 a CA-11). No cambia nada visible.
- **Fase 2. Pago.** Carrito, checkout, dos pedidos con un pago y reembolsos (CA-3, CA-5 a CA-8, CA-12, CA-13).
- **Fase 3. Tienda.** Ficha, listados, JSON-LD, cuenta, emails y E2E completo (CA-1, CA-2, CA-4, CA-14). El campo de la fecha aparece en el panel en esta fase: hasta entonces nadie puede reservar.

## Decisiones
- **D-1. Qué se puede reservar (CA-1).** `canReserve()`: producto visible y normal (ni pack ni packaging), reponible, variante activa, 0 unidades de stock normal y `restockBy` de hoy en adelante. `restockBy` es un campo de fecha nuevo del producto. Si la fecha ya pasó, no se aceptan reservas nuevas y queda «Avísame» (F-063). Las unidades en Ofertas no impiden reservar.
- **D-2. Carrito.** La línea de reserva es un tercer origen, como la de Ofertas (F-014 D-10): la cookie guarda `2` donde Ofertas guarda `1`. Si el stock vuelve antes de pagar, la línea pasa a ser normal y el carrito lo dice. No hay límite de unidades por la reserva (CA-3), pero se mantiene el tope técnico de 99 por línea del carrito.
- **D-3. Cuenta (CA-4, CA-5).** «Pagar» con reservas y sin sesión lleva a entrar y vuelve al carrito. El servidor comprueba el email verificado, y la sesión de Stripe lleva `customer_email` fijo, como con el saldo (F-045 D-9). Comprar productos disponibles sigue sin pedir cuenta.
- **D-4. Envío.** En un carrito mixto, el cliente paga un envío, el del pedido disponible, y el umbral de envío gratis cuenta todo el carrito. El envío de la reserva es 0 y a cargo de la tienda. Un carrito con solo reservas paga el envío normal, con su umbral, porque es su único envío (decisión 2 del responsable, 24-12-2026).
- **D-5. Dos pedidos, un pago (CA-6).** `orders.kind` (`sale` o `reservation`) y `linked_order_id`. El índice único de `stripe_session_id` pasa a ser `(stripe_session_id, kind)`, que mantiene la idempotencia. Los dos pedidos se crean en la misma transacción del webhook. El packaging va con el pedido disponible o, si no lo hay, con la reserva.
- **D-6. Reparto del dinero.** El saldo cubre primero el pedido disponible y después la reserva. Así cada pedido sabe cuánto cobró Stripe por él (`total − credit`), la suma es lo que cobró la sesión y ningún reembolso puede pasarse.
- **D-7. Reembolsos con un pago compartido.** Los de la tienda llevan el número de pedido en `metadata.order`, y `chargeRefunded` los apunta en ese pedido. Uno hecho a mano en Stripe no lo lleva: se apunta primero al pedido disponible, hasta lo que cobró, y el resto a la reserva, con una alerta para revisarlo.
- **D-8. La línea reservada.** Estado de línea `reserved` y `reserved_until`, la fecha que el cliente vio al pagar (CA-13), que viaja en los metadatos de Stripe. Si al llegar el pago ya hay unidades para la línea entera, se asigna en el momento.
- **D-9. Asignación (CA-9, CA-10).** `assignReservations(tx, variantId)` corre en las tres operaciones que suben stock (`receiveLot`, `adjustLot`, `returnToLots`), dentro de su transacción y antes de decidir los avisos de F-063: primero reservas, después avisos, y solo si sobra algo. Recorre la cola por fecha del pedido, y cada línea consume con `consume()` (FEFO y movimiento `sale`), entera o nada. Un lote que va directo a Ofertas no sirve reservas. Si el lote no alcanza para la primera, sigue esperando y se sirve la siguiente que quepa entera (decisión 1 del responsable, 24-12-2026). Toda transacción que puede servir la cola toma antes que nada un bloqueo único (`lockQueue`): sin él, un reembolso y un lote a la vez podrían interbloquearse, y el reembolso lo haría cuando Stripe ya ha devuelto el dinero. También lo toma el pago de una reserva, para que un lote que llega en ese momento no se la salte. Las ventas normales no.
- **D-10. Estados (CA-11).** El pedido nace `reserved`. Al quedar todas sus líneas asignadas o reembolsadas, y al menos una asignada, pasa a `preparing`, con historial y un email (clave única por pedido).
- **D-11. Panel.** Reembolsar una línea reservada no devuelve stock, porque nunca salió, y la saca de la cola. En un pedido `reserved` se puede editar la dirección dentro del mismo país (el envío no se recalcula), pero no las líneas (F-042). No admite envíos hasta estar en preparación. Archivar un producto con reservas muestra un aviso y no las toca.
- **D-12. Cliente (CA-8, CA-12).** La cuenta muestra fecha de reserva, fecha máxima y posición en la cola, calculada al leer. No hay botón de cancelar: llega con F-061. Los emails llevan la fecha, pero no la posición, que cambia con cada lote. Quien se registra desde «Reservar» también vuelve a la ficha: el destino se guarda con la petición de alta, no en el enlace del email.

## Datos
Una migración: `products.restock_by`, `orders.kind` (por defecto `sale`), `orders.linked_order_id`, `orders_lines.reserved_until`, el valor `reserved` en el estado de línea y el índice de D-5. Los pedidos existentes quedan como `sale`.

## Comprobación de la constitución
- I y IX: «Reservar» es un formulario con Server Action; sin JavaScript nuevo salvo el del bloque de compra actual.
- II y III: textos en es, en y de; axe en cada página del E2E.
- IV: asignación, pedido y movimientos en una transacción; dinero solo por Stripe; importes del servidor.
- VI: reservar exige sesión comprobada en el servidor; no se guardan datos personales nuevos.

## Pruebas
- Unitarias (100 % de ramas): `canReserve`, cola, separación en 2 pedidos, reparto del saldo, atribución de reembolsos, carrito con reservas.
- Integración: lote de 3 con reservas de 2 y 2; venta normal simultánea; webhook repetido con 2 pedidos; reembolso de cada pedido sin pasar de lo cobrado; reembolso manual en Stripe; lote que sirve reservas y avisa solo si sobra; devolución que sirve una reserva.
- E2E: los de la spec.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Reembolsar de más con un pago compartido | D-6 y D-7; Stripe además rechaza pasar de lo cobrado |
| Crear pedidos dobles si el webhook se repite | Índice único de D-5 y el bloqueo por sesión que ya existe |
| Interbloqueo entre un lote nuevo y un reembolso | Los pedidos de la cola se bloquean siempre en el mismo orden; si Postgres corta una, se repite entera |
| Reembolsos desde el panel de Stripe sin registrar | Depende de añadir `charge.refunded` al webhook (F-043, aplazado por el responsable); se pueden seguir haciendo desde el panel de la tienda |
