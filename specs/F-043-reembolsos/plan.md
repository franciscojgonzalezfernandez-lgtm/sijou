# F-043 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (21-12-2026): el responsable pidió empezar con los pagos |
| Spec | [spec.md](./spec.md) |
| Depende de | F-040 (gestión de pedidos), F-033 (pedidos desde Stripe), F-044 fase 1 (cambios y desistimientos, que deja calculado el importe a devolver) |

## Resumen técnico
Un formulario «Reembolsar» en la ficha del pedido (`OrderPanel`, en español) que elige líneas, cantidades y el envío, calcula el importe y deja bajarlo hasta el máximo que queda. El servidor bloquea el pedido, comprueba el máximo, pide el reembolso a Stripe con una clave de idempotencia que nace con el formulario y, solo si Stripe lo acepta, registra el reembolso, devuelve las unidades al stock si se pidió, cambia el estado y encola el email. Los reembolsos hechos en el panel de Stripe llegan por el webhook `charge.refunded` y se registran igual, sin líneas.

## Modelo de datos
- **`orders.refunds`** (array, oculto en el formulario de Payload, solo lectura):

| Campo | Tipo | Notas |
|---|---|---|
| `stripeRefundId` | text, único | El id de Stripe (`re_…`): un reembolso se registra una sola vez, venga del panel o del webhook |
| `amount` | number | Rappen |
| `lines` | json | `[{ lineId, quantity, amount }]`; vacío si vino de Stripe |
| `shipping` | number | Rappen del envío incluidos (0 si no) |
| `restocked` | json | `[{ lineId, lotId, quantity }]` (CA-2) |
| `reason` | text | Motivo (opcional, 500 caracteres) |
| `source` | select | `panel`, `stripe`, `shortage` (F-033), `withdrawal` (F-044) |
| `createdAt`, `createdBy` | | Autor: email de la administradora, o «Stripe» |

- **Línea:** nuevo `refundedQuantity` (unidades ya reembolsadas). `refundedAmount` pasa a sumar todos los reembolsos de la línea. Una línea con todas sus unidades reembolsadas pasa a `refunded`.
- **Pedido:** `refunded` pasa a ser el total reembolsado, de cualquier origen (hoy solo el de falta de stock), y su etiqueta cambia a «Reembolsado». `refundStatus` sigue siendo el reembolso de falta de stock pendiente (F-033).
- Migración: tabla `orders_refunds` (índice único en `stripe_refund_id`), la columna `refunded_quantity` de la línea (las líneas ya reembolsadas por falta de stock quedan con todas sus unidades) y la plantilla de email `refund`. El motivo de stock es `return`, de F-044: no hace falta uno nuevo.
- `orders.refunds.requestId`: el `requestId` del formulario, para reconocer el segundo envío (D-2).

## Rutas y contratos
- `POST /api/orders/:id/refunds` `{ requestId, lines: [{ lineId, quantity, restockLotId? }], shipping: boolean, amount, reason }` → 201 con el pedido. Solo administradoras.
  - Comprueba la forma de los datos, las cantidades (no más de lo que queda por reembolsar en cada línea) y el importe (> 0 y ≤ máximo).
  - 409 si el pedido no admite reembolsos (sin pago: `reserved`, `cancelled`, o ya todo devuelto).
  - 502 con el mensaje de Stripe si Stripe lo rechaza (CA-6).
- `POST /api/orders/:id/refunds/shortage` → repite el reembolso de falta de stock pendiente con su misma clave `order-<id>-shortage` (nota de F-033).
- Webhook: se añade `charge.refunded` a `HANDLED_EVENTS`.

## Decisiones
- **D-1. Máximo reembolsable (CA-1).** Lo que se cobró (`total`) menos todo lo ya reembolsado. Por línea: `unitPrice` × unidades que quedan por reembolsar. *Corregido al implementar (21-12-2026):* `unitPrice` ya es lo cobrado por unidad, con la promoción aplicada, y el total es la suma de las líneas (el packaging es una línea más) y el envío (F-033); no hay un descuento del pedido que repartir. El envío se puede incluir una vez. El importe propuesto es la suma de lo elegido, sin pasar del máximo; se puede bajar, nunca subir por encima del máximo, y se puede reembolsar un importe sin líneas (un gesto comercial). Si se baja, se reparte entre las líneas y el envío en proporción, con el resto de céntimos en la última parte, para que `refundedAmount` de cada línea cuadre.
- **D-2. Doble clic (CA-3).** El formulario lleva un `requestId` (UUID) que nace al abrirlo. La clave de Stripe es `order-<id>-refund-<requestId>`: dos envíos del mismo formulario son un solo reembolso en Stripe. Además, `stripeRefundId` único hace que el segundo registro no haga nada y responda con el pedido tal como quedó.
- **D-3. Primero Stripe, luego la base de datos (CA-6).** Dentro de la transacción y con el pedido bloqueado (`FOR UPDATE`), se calcula, se llama a Stripe y se escribe. Si Stripe falla, se deshace todo y el panel enseña el error. Si la base de datos fallase después de que Stripe aceptara, el webhook `charge.refunded` registra el reembolso (D-5) y la alerta `stripe-refund` avisa. El bloqueo dura lo que tarda Stripe (8 s como mucho); es una acción poco frecuente de una sola persona.
- **D-4. Vuelta al stock (CA-2).** Por línea, una casilla «Devolver al stock» con un desplegable de lotes de esa variante. Por defecto, el lote de donde salió la venta (`returnToLots` de F-044). Se puede elegir otro lote activo de la misma variante. Movimiento con motivo `return` y referencia al pedido. Un pack devuelve sus componentes.
- **D-5. Reembolsos hechos en Stripe (CA-7).** `charge.refunded` trae los reembolsos del cargo. Cada uno que no esté registrado (por `stripeRefundId`) se apunta con `source: stripe`, sin líneas, y suma a `refunded`. Si con eso se ha devuelto todo, el pedido pasa a `Reembolsado`. Se encola el email. Hay que añadir `charge.refunded` al destino de eventos en Stripe (paso manual, en `docs/payments.md`).
- **D-6. Estado (CA-4).** Devuelto todo → `refunded` (la máquina de estados ya lo permite desde `paid`, `preparing`, `shipped`, `delivered` y `exchange`). Si no, el estado no cambia y el panel muestra «Reembolsado parcialmente: X de Y CHF» (`refunded > 0`), sin campo nuevo.
- **D-7. Email (CA-5).** Plantilla `refund` en los tres idiomas: importe, líneas si las hay, y «llegará a tu cuenta en 5 a 10 días hábiles, según tu banco». Con la clave `refund:<stripeRefundId>`, así el panel y el webhook no lo mandan dos veces.
- **D-8. Desistimientos (F-044 fase 2).** En un caso de desistimiento recibido, el formulario se abre con sus líneas y su importe (`refundDue`), y el reembolso se registra con `source: withdrawal`.

## Lógica de dominio (`src/domain/orders/refunds.ts`, 100 % de ramas)
- `paidPerUnit(order)`: reparto del descuento (D-1).
- `refundable(order)`: máximo total, por línea y del envío.
- `planRefund(order, input)`: líneas válidas o errores con mensaje en español; importe propuesto y máximo.
- `afterRefund(order, refund)`: totales, líneas que pasan a `refunded` y estado nuevo (D-6).
- `stripeRefunds(charge, recorded)`: los reembolsos del webhook que faltan por registrar (D-5).

## Constitución
- Stock solo en transacciones y con su `stock_movement` (D-4). Webhook firmado e idempotente (`stripeRefundId` único, D-5). Panel en español; email en los tres idiomas. Sin datos personales nuevos.

## Pruebas
- Unitarias: reparto del descuento, máximos, validaciones, estado final, reembolsos de Stripe que faltan.
- Integración, con un `StripeApi` de prueba: reembolso parcial con vuelta al stock (movimiento, línea, email), doble envío (un solo reembolso), Stripe falla (nada escrito), todo devuelto (estado), webhook de un reembolso ya registrado (no hace nada) y de uno hecho en Stripe (se registra).
- E2E con el *sandbox* de Stripe (solo en CI, que tiene las claves): un pedido pagado de verdad con `pm_card_visa`, reembolso parcial de una línea con vuelta al stock, stock y email comprobados; axe en el formulario.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Stripe acepta y la base de datos falla | El webhook lo registra (D-5) y salta la alerta |
| Descuadre de céntimos al repartir el descuento | Reparto con resto en la última línea, con pruebas de suma exacta |
| El E2E no se puede ejecutar en local (sin acceso a Stripe) | Integración con `StripeApi` de prueba; E2E en CI |

## Notas de la implementación (21-12-2026)
- **D-9. Stripe se pide al final.** Dentro de la transacción, primero se valida, se devuelven las unidades al stock y solo después se llama a Stripe; así un formulario rechazado o un lote equivocado no llegan a Stripe. El cliente de Stripe se crea al usarlo: sin claves, un formulario inválido se rechaza igual y uno válido responde con el error de Stripe (502).
- **D-10. El reembolso por falta de stock se apunta.** Cuando Stripe lo acepta (al crear el pedido o con «Repetir el reembolso») se guarda con `source: shortage`, sin sumar otra vez a `refunded`, que ya lo contaba. El webhook lo reconoce por `metadata.cause = out_of_stock` y tampoco lo suma ni manda email (el cliente ya lo vio en la confirmación).
- **D-11. Webhook sin la sesión.** `charge.refunded` no trae el `site` de la sesión: el pedido se busca por `payment_intent`; si no es de esta tienda (otro entorno con la misma cuenta) se ignora. Los reembolsos se piden a Stripe (`refunds.list`), porque las versiones recientes de la API ya no incluyen `charge.refunds` en el evento. Cuentan los `succeeded`, `pending` y `requires_action`; los `failed` y `canceled`, no.
- **Límite conocido.** Un reembolso parcial de una línea que aún no se ha enviado no cambia lo que se envía: el envío (F-040) va por líneas enteras. Si hace falta, se apunta en las notas del pedido; F-042 (editar pedidos) lo resolverá.
