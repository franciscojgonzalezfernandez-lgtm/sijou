# F-060 — Tareas

## Fase 1: cola y asignación
- [x] Reglas puras: `canReserve`, orden de la cola y asignación sin partir líneas (CA-1, CA-9, CA-10)
- [x] Migración: `restock_by`, `kind`, `linked_order_id`, `reserved_until`, estado de línea `reserved`, índice por sesión y tipo (D-5, D-8)
- [x] `assignReservations` en `receiveLot`, `adjustLot` y `returnToLots`, antes de los avisos de F-063 (D-9)
- [x] El pedido completo pasa a «En preparación», con historial y email (CA-11, D-10)
- [x] El panel entiende la línea reservada: etiqueta, sin envíos, sin editar líneas, reembolso sin devolver stock (D-11)

## Fase 2: pago
- [x] Carrito con líneas de reserva (D-2) y envío (D-4)
- [x] Checkout con cuenta verificada (CA-5) y aviso de los dos pedidos (CA-7)
- [x] Webhook: dos pedidos y un pago (CA-6), reparto del saldo (D-6)
- [x] Reembolsos con un pago compartido (D-7)

## Fase 3: tienda
- [x] Fecha máxima en el panel y ficha con «Reservar» (CA-1, CA-2, CA-4)
- [x] Listados y JSON-LD `BackOrder` (CA-14)
- [x] Cuenta y emails con fechas y posición en la cola (CA-8)
- [x] Aviso al archivar un producto con reservas
- [x] E2E de la spec
