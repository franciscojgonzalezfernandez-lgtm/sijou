# F-044 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Fase 1 aprobada por delegación (20-12-2026): el responsable pidió avanzar por prioridad con lo que no necesita su revisión, salvo los pagos |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-040 ✅, F-013 ✅, F-041 ✅, F-053 (página «Cambios y devoluciones»); F-043 para el reembolso del desistimiento (fase 2) |

## Fases
- **Fase 1 (esta):** CA-1 a CA-6, CA-9, y de CA-7 y CA-8 todo lo que no mueve dinero: registrar el desistimiento dentro de plazo (y bloquearlo fuera), marcar «precinto abierto» al recibir y calcular el importe a reembolsar. Solo toca el panel, el stock y los emails.
- **Fase 2 (con F-043, sesión de pagos):** el botón que hace el reembolso del desistimiento por Stripe con ese importe. Hasta entonces el panel muestra el importe y la administradora lo devuelve desde Stripe; el webhook `charge.refunded` de F-043 (CA-7) lo reflejará en el pedido.

## Resumen técnico
Un pedido entregado puede tener **casos de cambio o desistimiento**. Cada caso guarda qué líneas y cuántas unidades vuelven, el motivo, su estado y lo que pasó con cada unidad al recibirla. Igual que los envíos de F-040, los casos viven dentro del pedido y cada acción es un endpoint que abre una transacción, bloquea el pedido (`FOR UPDATE`), pregunta a reglas puras y guarda el cambio con su historial.

- **Reglas puras:** `src/domain/orders/exchanges.ts` (estados, qué se puede devolver, plazo de desistimiento, importe a reembolsar).
- **Escritura:** `src/lib/exchanges.ts`, que usa el stock de `src/lib/stock.ts` (devolver a su lote) y `src/lib/packs.ts` (sacar la sustitución por FEFO).
- **Panel:** una sección «Cambios y devoluciones» dentro de `OrderPanel`, en un componente aparte (`ExchangePanel`).

## Modelo de datos
Colección `orders`, array nuevo `exchanges` (migración `order_exchanges`), oculto en el formulario genérico como `shipments`:

| Campo | Tipo | Notas |
|---|---|---|
| `kind` | select | `exchange` (cambio) o `withdrawal` (desistimiento UE) |
| `reason` | select | `defective`, `wrongItem`, `other`. Obligatorio en un cambio; vacío en un desistimiento |
| `comment` | textarea | Opcional, hasta 1000 caracteres |
| `status` | select | `requested`, `received`, `replacementSent`, `closed` (CA-2) |
| `lines` | json | `[{ lineId, quantity, outcome }]`; `outcome` vacío hasta recibir: `restocked`, `damaged` o `sealBroken` |
| `returnCost` | number | Rappen, opcional: lo que pagó la tienda por el envío de vuelta (CA-5) |
| `refundDue` | number | Rappen; solo desistimiento, calculado al recibir (CA-7, CA-8) |
| `shipmentId` | text | El envío de la sustitución (CA-4) |
| `createdAt`, `createdBy`, `receivedAt`, `closedAt` | date / text | Quién y cuándo |

`stock_movements.reason` gana dos valores: `return` («Devolución de cliente», entra al lote) y `exchange` («Sustitución por cambio», sale por FEFO). `ref_type` sigue siendo `order` con el id del pedido.

### Estados (CA-2)
| Caso | Recorrido |
|---|---|
| Cambio | `requested` → `received` → `replacementSent` → `closed` |
| Desistimiento | `requested` → `received` → `closed` |

El pedido pasa de `delivered` a `exchange` al abrir el caso y vuelve a `delivered` al cerrarlo (transiciones ya previstas en F-040), con su línea en el historial.

## Rutas, acciones y contratos
Endpoints de la colección, con sesión de administrador (401 sin ella) y errores con la forma de validación de Payload (400 con `errors`), como F-040:

- `POST /orders/:id/exchanges` `{ kind, reason, comment, returnCost, lines: [{ lineId, quantity }] }` (CA-1, CA-7): solo en un pedido `delivered` y sin otro caso abierto. Las líneas son de producto, enviadas, y la cantidad no pasa de lo que queda por devolver. Un desistimiento solo dentro de plazo (D-3).
- `POST /orders/:id/exchanges/:exchangeId/received` `{ lines: [{ lineId, outcome }], returnCost }` (CA-3, CA-5, CA-8): cada línea vuelve al stock (`restocked`) o se da de baja (`damaged`); en un desistimiento también `sealBroken`, que no se reembolsa. Calcula `refundDue` en un desistimiento.
- `POST /orders/:id/exchanges/:exchangeId/replacement` `{ carrier, trackingNumber, trackingUrl }` (CA-4): solo en un cambio recibido. Saca las unidades por FEFO con el motivo `exchange`, registra un envío pagado por la tienda y encola el email «Tu pedido está en camino» (F-041) con las unidades de sustitución. Sin stock suficiente no cambia nada y lo dice: «No hay stock para la sustitución: ofrece un reembolso (F-043) o espera a reponer».
- `POST /orders/:id/exchanges/:exchangeId/close` (CA-2): un cambio con la sustitución enviada, o un desistimiento recibido.

`GET /orders/:id` ya devuelve el array; el panel calcula el plazo con la misma regla pura (D-3).

## Componentes de interfaz
- **`ExchangePanel`** (dentro de `OrderPanel`, solo panel, en español): el plazo de desistimiento del pedido (CA-9: «Dentro del plazo de desistimiento hasta el 05-01-2027» o «Fuera de plazo» / «Envío fuera de la UE»); los casos con sus líneas, estado, coste de vuelta e importe a reembolsar; y el formulario de la acción que toca en cada estado (abrir, recibir, enviar la sustitución, cerrar). Controles nativos con etiqueta y errores enlazados, como el resto de `OrderPanel`.
- **Mi cuenta (CA-6):** junto a «¿Problema con tu envío?» de cada pedido, un enlace a la página legal «Cambios y devoluciones» si está publicada (F-053). Texto nuevo en `Account` (es, en, de).

## Decisiones
- **D-1. Los casos dentro del pedido.** Como envíos y notas (F-040 D-2): se leen siempre con el pedido y se escriben en su transacción. Un solo caso abierto por pedido, para que el estado del pedido no sea ambiguo.
- **D-2. Devolver al stock = a los lotes de los que salió.** La unidad devuelta vuelve a los lotes que la venta de ese pedido consumió (movimientos `sale` del pedido y la variante, menos lo ya devuelto), con movimiento `return` (+n). En un pack, a los lotes de sus componentes según la composición actual del pack. Si la venta no dejó movimientos suficientes (pedido antiguo o datos raros), se rechaza y se usa «Mover stock» (F-019) a mano. Dar de baja (`damaged`) no mueve stock: la unidad ya salió con la venta; queda registrado en el caso.
- **D-3. Plazo de desistimiento (CA-7, CA-9).** País de envío en la UE (los 27) y hoy (Zúrich) no más tarde que el día de entrega + 14 días naturales. El día de entrega es el último `deliveredAt` de los envíos originales (los que llevan líneas del pedido; los de sustitución no cuentan). Suiza no está en la UE: el panel dice «Envío fuera de la UE». Fuera de plazo, abrir un desistimiento se rechaza.
- **D-4. Importe del desistimiento (CA-7, CA-8).** Suma de precio pagado × unidades de las líneas devueltas sin «precinto abierto». Si el desistimiento cubre todas las unidades de producto del pedido, se suman también el envío inicial y el packaging. Se guarda en `refundDue` al recibir; el reembolso lo hace la fase 2.
- **D-5. «Precinto abierto» no vuelve al stock.** Un cosmético abierto no se puede revender: en un desistimiento, `sealBroken` equivale a dar de baja y además excluye la línea del reembolso.
- **D-6. La sustitución, sin tocar las líneas del pedido.** El envío de sustitución se registra en `shipments` con `paidByShop = true` y `lineIds` vacío; el caso guarda su id. Las líneas del pedido siguen «Enviadas» y los totales no cambian: no hay dinero de por medio.
- **D-7. Coste del envío de vuelta (CA-5).** Importe a mano en CHF, al abrir o al recibir; se guarda en Rappen. Es solo un registro: no mueve dinero.

## Lógica de dominio (`src/domain/orders/exchanges.ts`)
- `parseExchange(input)`, `planExchange(order, input, today)` → líneas y cantidades válidas o errores (CA-1, CA-7).
- `withdrawalWindow(country, deliveries, today)` → `{ kind: "open", until } | { kind: "closed", until } | { kind: "notEu" } | { kind: "notDelivered" }` (CA-9).
- `parseReceipt(exchange, input)` → resultado por línea (CA-3, CA-8).
- `withdrawalRefund(order, exchange)` → Rappen (D-4).
- `canReplace`, `canClose` (CA-2).
Cobertura 100 % de ramas.

## Comprobación de la constitución
- [x] I. Lighthouse: la tienda solo gana un enlace en «Mi cuenta» (fuera del índice, ya renderizada en cada visita). Sin JavaScript nuevo en la parte pública.
- [x] II. Accesibilidad AA: controles nativos con etiqueta, errores enlazados, mensajes con `role="status"`/`alert`; axe en el detalle del pedido (E2E).
- [x] III. SEO e i18n: panel en español; el enlace de la cuenta, en los 3 idiomas; el email de la sustitución es el de F-041.
- [x] IV. Integridad del dominio: devolver y sacar stock solo dentro de la transacción que bloquea el pedido, con su `stock_movement`. Ningún movimiento de dinero (el reembolso es de F-043).
- [x] V. Pruebas: unitarias al 100 %, integración con Postgres real y E2E.
- [x] VI. Seguridad y privacidad: todos los endpoints exigen sesión del panel; no hay datos personales nuevos.
- [x] VII. Simplicidad: sin dependencias ni colecciones nuevas.

## Pruebas
- **Unitarias:** estados y acciones permitidas; cantidades (ajenas, packaging, de más, repetidas, ya devueltas); plazo (UE dentro, día 14, día 15, Suiza, sin entrega, entrega parcial); recibir (resultados válidos por tipo, `sealBroken` solo en desistimiento); importe (parcial, total con envío y packaging, con precinto abierto).
- **Integración (Postgres real):** abrir un cambio → recibir con una unidad al stock y otra dañada (lote y movimiento `return`) → sustitución por FEFO (movimiento `exchange`, envío pagado por la tienda, email encolado) → cerrar (pedido `delivered`, historial); sin stock para la sustitución no cambia nada; un desistimiento fuera de plazo se rechaza; dentro de plazo con precinto abierto, importe sin esa línea; un segundo caso abierto se rechaza.
- **E2E:** en el panel, sobre un pedido entregado sembrado: abrir un cambio → recibir (vuelve al stock) → enviar la sustitución → ver el email en la lista → cerrar; axe en el detalle. En «Mi cuenta», el enlace a la política cuando la página está publicada.

## Riesgos y alternativas
| Riesgo | Mitigación |
|---|---|
| Devolver a un lote equivocado | Solo a lotes que la venta de ese pedido consumió (D-2); el resto, a mano con motivo |
| Un caso abierto deja el pedido en «Cambio / devolución» | Es la señal que quiere la administradora; al cerrar vuelve a «Entregado» |
| Desistimiento registrado sin reembolso hasta la fase 2 | El panel muestra «Reembolso pendiente: X CHF»; la tienda aún no está abierta al público |

*Alternativa descartada:* una colección `exchanges` aparte. Añade permisos, listado y relaciones para algo que siempre se mira desde su pedido.
