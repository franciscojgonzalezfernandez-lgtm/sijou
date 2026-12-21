# F-042 — Tareas

## Fase 1
- [x] Dominio (`src/domain/orders/edits.ts`, 100 % de ramas): validación, precios, envío, diferencia y liquidación (D-1…D-6)
- [x] Migración: tabla `orders_edits`, entidad `orders` en la auditoría, plantilla `order-edited`
- [x] `src/lib/order-edits.ts`: vista previa y confirmación en una transacción (stock, líneas, totales, saldo o tarjeta, auditoría, email)
- [x] Endpoints `/:id/edits/preview` y `/:id/edits`
- [x] Panel: bloque «Editar el pedido» e historial de ediciones (D-9)
- [x] Email `order-edited` en es, en y de (D-8)
- [x] Reparto de reembolsos posteriores con lo abonado en ediciones (D-5)
- [x] Unitarias, integración y E2E con axe

## Fase 2 (pagos pendientes)
- [x] Dominio: liquidación al alza (saldo primero, mínimo de Stripe), caducidad del enlace, bloqueos (D-10, D-11)
- [x] Colección `order-payments` («Pendientes de pago») y migración
- [x] Edición al alza: saldo, pago pendiente y email con el enlace (D-10, D-17)
- [x] Bloqueo de envíos, reembolsos, cambios y ediciones con un pago abierto (D-11)
- [x] Página de pago `/[locale]/pay/[token]` con Stripe embebido y 404 real para enlaces desconocidos (D-12)
- [x] Rama del webhook: pagado una sola vez; pago tardío reembolsado (D-13)
- [x] Reversión a los 7 días desde el cron de la bandeja de salida; `stuck` y «Dar por cerrado sin cobrar» (D-14)
- [x] «Pagos pendientes» con el botón de pagar en la cuenta (D-15)
- [x] `refundParts` con ediciones al alza (D-16)
- [x] Pruebas: unitarias, integración (crear, bloquear, pagar, revertir, `stuck`) y E2E (página de pago, cuenta, panel)
- [ ] Fase 3 (si hace falta): reembolsar desde el panel lo pagado en un pago de diferencia (D-16)
