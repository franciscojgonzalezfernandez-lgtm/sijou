# F-043 — Tareas

- [x] Dominio (`src/domain/orders/refunds.ts`, 100 % de ramas): máximo, formulario, reparto del importe, estado final, reembolsos de Stripe que faltan
- [x] Modelo: `orders.refunds`, `refundedQuantity` en la línea, plantilla `refund`; migración con relleno de las líneas sin stock
- [x] `POST /api/orders/:id/refunds`: bloqueo, validación, vuelta al stock (lote de la venta o elegido, packs por componentes), Stripe con clave de idempotencia, registro, estado, historial y email
- [x] `POST /api/orders/:id/refunds/shortage`: repetir el reembolso por falta de stock (nota de F-033)
- [x] Webhook `charge.refunded` (CA-7), idempotente por `stripeRefundId`
- [x] Email «reembolso» en es, en y de
- [x] `RefundPanel` en la ficha del pedido; desistimiento recibido → formulario relleno (D-8, fase 2 de F-044)
- [x] Unitarias, integración (Stripe de prueba) y E2E: formulario con axe; reembolso real en el *sandbox* dentro de la prueba de pago (solo CI)
- [x] `docs/payments.md`: sección de reembolsos y el paso manual de `charge.refunded`
- [ ] Paso manual del responsable: añadir `charge.refunded` al destino de eventos de Stripe (*sandbox* y producción)
