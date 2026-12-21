# F-014 — Tareas

## Fase 1
- [x] Migración: `lots.offer_since`, `products.offer_discount`, motivo `offer`, restricción de `delta`, `low_stock_alerts`, plantilla `stock-digest`
- [x] Dominio `offers.ts` (precio de oferta, paso a oferta, retirada, stock bajo una vez, resumen vacío) y lotes por «bolsa» normal u oferta (100 %)
- [x] `consume`, `availableStock`, `unitsAvailable` ignoran los lotes en oferta; `consume` acepta `pool: "offer"`
- [x] `receiveLot` mete en Ofertas un lote dentro de los N días (D-6); `retireLot` y `offerLot`
- [x] Proceso diario `GET /api/stock/daily` y programación en `vercel.json`
- [x] Email `stock-digest` al administrador
- [x] Campo «Descuento en Ofertas (%)» en el producto; «En Ofertas» en el bloque de stock del panel
- [x] Página «Ofertas» con precio de oferta, precio normal tachado, fecha y unidades
- [x] Unitarias, integración y E2E con axe

## Fase 2 (con la sesión de pagos)
- [ ] Línea de carrito «en oferta» con su precio calculado en el servidor
- [ ] Checkout y webhook: vender de lotes en oferta (`consume` con `pool: "offer"`)
- [ ] Botón «Añadir al carrito» en «Ofertas»
