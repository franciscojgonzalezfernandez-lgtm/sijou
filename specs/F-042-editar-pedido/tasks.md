# F-042 — Tareas

## Fase 1
- [ ] Dominio (`src/domain/orders/edits.ts`, 100 % de ramas): validación, precios, envío, diferencia y liquidación (D-1…D-6)
- [ ] Migración: tabla `orders_edits`, entidad `orders` en la auditoría, plantilla `order-edited`
- [ ] `src/lib/order-edits.ts`: vista previa y confirmación en una transacción (stock, líneas, totales, saldo o tarjeta, auditoría, email)
- [ ] Endpoints `/:id/edits/preview` y `/:id/edits`
- [ ] Panel: bloque «Editar el pedido» e historial de ediciones (D-9)
- [ ] Email `order-edited` en es, en y de (D-8)
- [ ] Reparto de reembolsos posteriores con lo abonado en ediciones (D-5)
- [ ] Unitarias, integración y E2E con axe

## Fase 2 (pagos pendientes)
- [ ] Tabla `order_payments`, página de pago, rama del webhook, pestaña «Pendientes de pago», botón «Pagar» y reversión a los 7 días (CA-4)
