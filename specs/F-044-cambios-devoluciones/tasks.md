# F-044 — Tareas

## Fase 1
- [x] Dominio: plazo de desistimiento, plan del caso, recepción, importe a reembolsar, estados (100 %)
- [x] Casos dentro del pedido (`orders.exchanges`), migración y motivos de stock `return` y `exchange`
- [x] Devolución al lote de la venta (`returnToLots`), también los componentes de un pack, con su `stock_movement`
- [x] Sustitución por FEFO con motivo `exchange`, envío pagado por la tienda y email «Pedido en camino»
- [x] Endpoints de abrir, recibir, enviar la sustitución y cerrar (solo administradoras)
- [x] `ExchangePanel` en la ficha del pedido (español, controles nativos con etiqueta)
- [x] CA-6: enlace a la política de cambios y devoluciones en «Mi cuenta» si la página existe
- [x] Pedido entregado de ejemplo en el seed para la E2E
- [x] Unitarias, integración y E2E con axe

## Fase 2 (sesión de pagos, con F-043)
- [x] Reembolso del desistimiento por Stripe con el importe calculado (F-043, D-8)
