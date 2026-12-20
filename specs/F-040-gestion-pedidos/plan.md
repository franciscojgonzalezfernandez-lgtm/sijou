# F-040 — Plan técnico

## Resumen técnico

Hasta ahora el panel solo enseñaba los pedidos (F-033): nadie podía tocarlos. Esta feature da a la administradora el trabajo diario con ellos: ver los **pendientes de preparar**, pasarlos a **En preparación**, registrar el **envío** con su seguimiento, marcarlos como **entregados**, apuntar **notas**, imprimir el **albarán** y **exportar a CSV**.

- **Reglas puras** en `src/domain/orders/management.ts`: la máquina de estados (CA-2), qué líneas puede llevar un envío (CA-4), cuándo un pedido queda enviado o entregado (CA-4, CA-5) y el CSV (CA-7).
- **Escritura** en `src/lib/order-management.ts`: cada acción abre una transacción, bloquea el pedido con `FOR UPDATE`, aplica la regla y guarda el cambio y su línea del historial juntos. El pedido sigue sin poder editarse por la API genérica de Payload: solo cambian las acciones de abajo.
- **Panel:** el listado de pedidos gana filtros accesibles y la exportación; el detalle gana un panel de gestión encima de los datos del pedido.

Esta feature no toca stock ni dinero: cancelar y reembolsar son de F-043, y los cambios y devoluciones, de F-044.

## Modelo de datos

Colección `orders` (F-033), con una migración `add_order_management`:

| Campo | Tipo | Notas |
|---|---|---|
| `status` | select | Se amplía a los 8 estados de CA-2: `paid`, `reserved`, `preparing`, `shipped`, `delivered`, `cancelled`, `refunded`, `exchange`. |
| `lines[].status` | select | Se añade `shipped` («Enviada») a `allocated` y `refunded`. |
| `paymentMethod` | text | Tipo de método de pago de Stripe (`card`, `twint`…). Lo rellena el webhook (D-8). |
| `shipments[]` | array | `carrier`, `trackingNumber`, `trackingUrl`, `paidByShop` (lo paga la tienda), `lineIds` (json: ids de las líneas), `shippedAt`, `deliveredAt`, `createdBy`. |
| `notes[]` | array | `text`, `author`, `at`. Solo se añaden; no se editan ni se borran (CA-6). |
| `history[]` | array | `from`, `to`, `by` (email, o vacío si fue el sistema), `at`. Una fila por cambio de estado (CA-3). |

Los pedidos anteriores a esta feature no tienen historial: el panel enseña su creación a partir de `createdAt`.

### Máquina de estados (CA-2)

| Desde | Puede pasar a |
|---|---|
| `reserved` | `paid`, `cancelled`, `refunded` |
| `paid` | `preparing`, `shipped`, `cancelled`, `refunded`, `exchange` |
| `preparing` | `paid`, `shipped`, `cancelled`, `refunded`, `exchange` |
| `shipped` | `delivered`, `refunded`, `exchange` |
| `delivered` | `refunded`, `exchange` |
| `exchange` | `shipped`, `delivered`, `refunded` |
| `cancelled`, `refunded` | (finales) |

De estas, la administradora hace **a mano** en esta feature: `paid` ↔ `preparing` y `shipped` → `delivered`. `shipped` lo pone el sistema al registrar el envío que completa el pedido. El resto las usarán sus features (`cancelled` y `refunded`: F-043; `exchange`: F-044; `reserved`: F-060) y hoy el panel no las ofrece.

## Rutas, acciones y contratos

Endpoints de la colección (`/api/orders/...`), todos con sesión de administrador (401 sin ella) y errores como los de validación de Payload (400 con `errors`):

- `POST /:id/status` `{ to }`: una transición manual. Rechaza las que no están en la tabla o no son manuales. `delivered` marca también como entregados los envíos que no lo estuvieran.
- `POST /:id/shipments` `{ carrier, trackingNumber, trackingUrl, paidByShop, lineIds }`: registra un envío (CA-4). Las líneas tienen que ser del pedido y estar `allocated`. Pasan a `shipped`. Si no queda ninguna línea de producto por enviar, el pedido pasa a `shipped`; si quedan, a `preparing`. El packaging viaja con el primer envío.
- `POST /:id/shipments/:shipmentId/delivered`: marca un envío como entregado. Cuando lo están todos y el pedido está `shipped`, el pedido pasa a `delivered` (CA-5).
- `POST /:id/notes` `{ text }`: nota interna (CA-6), hasta 2000 caracteres.
- `GET /export` `?status=&from=&to=&q=`: CSV de los pedidos filtrados (CA-7), con los mismos filtros que el listado.
- `GET /:id/packing-slip`: albarán imprimible (CA-10), una página HTML sin precios, en el idioma del cliente.

El webhook de pago (F-033) apunta además el método de pago y la primera línea del historial («Pagado», sistema).

## Componentes de interfaz

Todos son del panel (español) y no cuentan para el presupuesto de la tienda.

- **`OrderFilters`** (encima de la tabla): estado (con la opción **«Pendientes de preparar»** = `paid` + `preparing`), fechas desde y hasta, y el botón **«Exportar a CSV»** con el filtro aplicado. Controles nativos con etiqueta, como `AuditFilters`. La búsqueda es la de Payload, sobre número, email y destinatario (CA-1).
- **Columnas del listado:** número, fecha, destinatario, total (en CHF, no en céntimos), estado y país.
- **`OrderPanel`** (arriba en el detalle): estado y sus acciones, líneas con su estado y el packaging destacado, dirección y datos de empresa, método de pago, envíos (con formulario para registrar uno y botón de entregado), notas (con formulario) e historial. Enlace al albarán.
- A 375 px (CA-8) el panel se apila en una columna y las tablas hacen scroll dentro de su región, sin ensanchar la página.

## Dependencias nuevas

Ninguna.

## Decisiones

- **D-1 (CA-9 y CA-11 llegan con sus features):** la pestaña «Pendientes de pago» necesita los cobros de diferencias de F-042, y los pedidos enlazados de una reserva, F-060. Aquí quedan preparados el estado `reserved` y la máquina de estados. Se anota en la spec.
- **D-2 (envíos, notas e historial dentro del pedido):** son arrays del propio pedido, no colecciones aparte. Se leen siempre con él y nunca solos. Se escriben con SQL en la transacción que bloquea el pedido, como F-033.
- **D-3 («Enviado» lo pone el envío):** no hay botón «Marcar como enviado» sin datos: el pedido pasa a `shipped` al registrar el envío que deja todas las líneas de producto enviadas. Un envío parcial deja el pedido `preparing`. El número de seguimiento es opcional (hay envíos sin él), el transportista no.
- **D-4 (se puede volver de «En preparación» a «Pagado»):** para deshacer un clic equivocado, mientras no haya envíos.
- **D-5 (CSV con `;`, BOM y CRLF):** es lo que abre bien el Excel suizo y español. Importes con dos decimales y punto. Las celdas que empiezan por `=`, `+`, `-` o `@` llevan un apóstrofo delante, para que Excel no las ejecute como fórmulas. Máximo 5000 pedidos por exportación; con más, se pide acotar las fechas.
- **D-6 (albarán sin precios, en el idioma del cliente):** va dentro del paquete y puede ser un regalo. Textos en `messages/*.json` (es, en, de).
- **D-7 (el email de «pedido enviado» no es de esta feature):** es F-041. Registrar un envío aquí no manda nada al cliente todavía.
- **D-8 (método de pago, sin bloquear el pedido):** el webhook lo pregunta a Stripe después de guardar el pedido. Si falla, el pedido queda sin ese dato y no se reintenta: es informativo.

## Comprobación de la constitución
- [x] I. Lighthouse: sin cambios en la tienda pública. Nada nuevo en su bundle.
- [x] II. Accesibilidad AA: controles nativos con etiqueta, mensajes con `role="status"`/`alert`, regiones con scroll enfocables; axe en el listado y el detalle (E2E).
- [x] III. SEO e i18n: el panel va en español; el albarán, en el idioma del cliente desde `messages/`.
- [x] IV. Integridad del dominio: no toca stock ni dinero. Cada cambio de estado se guarda con su línea del historial en una transacción con el pedido bloqueado.
- [x] V. Pruebas: unitarias con 100 % de ramas (máquina de estados, envíos, CSV), integración con Postgres real y E2E.
- [x] VI. Seguridad y privacidad: todos los endpoints exigen sesión; el CSV y el albarán llevan datos personales y responden `Cache-Control: no-store`; el CSV neutraliza fórmulas.
- [x] VII. Simplicidad: sin dependencias, sin colecciones nuevas.

## Pruebas

- **Unitarias (`management.test.ts`):** todas las transiciones de la tabla y las prohibidas; cuáles son manuales; envío con líneas ajenas, repetidas, ya enviadas o reembolsadas; envío parcial y completo; entregado con uno o varios envíos; CSV (BOM, separador, comillas, fórmulas, una fila por línea).
- **Integración (Postgres real):** pagado → en preparación → envío → enviado → entregado, con su historial; transición inválida rechazada y nada escrito; envío parcial; nota; exportación filtrada; dos envíos simultáneos de la misma línea → solo uno.
- **E2E:** tras el pago de prueba de F-032/F-033, la administradora ve el pedido en «Pendientes de preparar», lo pasa a En preparación, registra el envío con seguimiento, lo marca entregado, añade una nota, abre el albarán y exporta el CSV; una transición inválida por la API responde 400; el listado y el detalle pasan axe, también en el viewport móvil. Sin sesión, la exportación y el albarán responden 401.

## Riesgos y alternativas

- **Dos personas sobre el mismo pedido:** el bloqueo `FOR UPDATE` ordena las acciones; la segunda ve el estado ya cambiado y recibe un error claro si su transición ya no vale.
- **Ampliar un enum de Postgres** no se puede deshacer dentro de una transacción en versiones antiguas: la migración solo añade valores, no quita ninguno.
- **Alternativa descartada:** hacer editable el pedido con el formulario genérico de Payload. No hay forma de garantizar las transiciones ni el historial, y un despiste cambiaría importes.

## Orden de trabajo

1. Reglas puras y sus pruebas.
2. Colección, migración y tipos.
3. Acciones con transacción y pruebas de integración.
4. Endpoints, CSV y albarán.
5. `OrderFilters`, `OrderPanel` y estilos (375 px).
6. Webhook: método de pago e historial inicial.
7. E2E, `docs/` y BACKLOG.
