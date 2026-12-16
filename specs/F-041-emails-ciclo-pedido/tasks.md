# F-041 — Tareas

Plan aprobado el 16-12-2026.

- [x] T1 Migración `add_order_lifecycle_emails`: `orders.access_token` (con relleno), `emails.order_id` (con relleno), `orders_lines.image_id` (con relleno), plantillas `order-shipped` y `order-delivered` (CA-3, CA-6, CA-7)
- [x] T1b Tamaño de imagen `email` (JPEG) en `media` y `pnpm media:sizes` para las fotos existentes (CA-7)
- [x] T2 Reglas puras `src/domain/orders/lifecycle-emails.ts` y sus pruebas unitarias (CA-1, CA-2, CA-3, CA-5)
- [x] T3 [P] Plantillas `orderShipped` y `orderDelivered` + textos es, en, de + pruebas de render (CA-1, CA-2, caso límite sin URL)
- [x] T4 `enqueueEmail` con `orderId`; F-033 guarda token, `orderId` y la foto de cada línea; enlace «Mis pedidos» y fotos en la confirmación y enlace al panel en el aviso a la tienda (CA-3, CA-4)
- [x] T5 Encolar en `addShipment`, `markShipmentDelivered` y `changeStatus`, dentro de la transacción + pruebas de integración (CA-1, CA-2, CA-5)
- [x] T6 [P] Página «Mis pedidos» `/[locale]/my-orders/[token]` (pedido del enlace + los demás del mismo email, con fotos) con rutas localizadas, `noindex`, `no-referrer`, `no-store`; ruta enmascarada en Sentry (CA-3, CA-7)
- [x] T7 [P] `GET /api/orders/:id/emails` y sección «Emails enviados» en `OrderPanel` (CA-6)
- [x] T8 Pedido de muestra en el *seed* de CI; «Mis pedidos» en `lighthouserc.cjs` (D-8)
- [x] T9 E2E: envío → email capturado → «Mis pedidos» → entregado → email de opinión → lista en el panel; token inventado → 404; axe (CA-1…CA-7)
- [x] T10 Lighthouse (Rendimiento ≥ 84, resto ≥ 90) y axe en CI
- [x] T11 Spec «Hecha», BACKLOG ✅, `docs/` si cambia algo de emails
