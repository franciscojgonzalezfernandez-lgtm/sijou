# F-019 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (16-12-2026); aprobado el 16-12-2026 junto con la spec |
| Spec | [spec.md](./spec.md) |
| Rama | `feat/F-019-panel-agil` |

## Resumen técnico
Solo cambia el panel. **No hay migración ni endpoint nuevo de escritura**: el formulario único llama a los mismos endpoints de F-013 (`POST /api/lots/receive` para un lote nuevo, `POST /api/lots/:id/adjust` para un lote existente), que ya validan, bloquean filas y escriben el movimiento en una transacción (constitución IV). La decisión «qué petición mando» es una función pura nueva.

1. **Dominio** `src/domain/stock/move.ts` (puro, 100 % de ramas):
   - `moveReasons(direction, newLot)`: motivos que ofrece cada modo (Añadir con lote existente: Entrada de mercancía, Corrección, Otro; Quitar: Rotura, Regalo, Corrección, Otro; lote nuevo: ninguno, siempre `receipt`).
   - `defaultLot(direction, lots, today)`: `"new"` al añadir; al quitar, el primer lote FEFO con unidades y sin caducar (si no, el primero con unidades).
   - `moveRequest(move)`: `{ path: "/receive", body }` o `{ path: "/:id/adjust", body }` con `delta = ±cantidad`. Errores de cliente (lote sin elegir, cantidad no entera o ≤ 0) antes de llamar al servidor.
   - `lotTone(lot, today, warningDays)` → `expired | soon | ok`; `stockTone(available, lowThreshold)` → `out | low | ok`; `stockSummary(lots, today, warningDays)` → disponible, caducado, caduca pronto, lotes con unidades.
2. **Endpoint de lectura** `GET /api/lots/of/:variant` añade `thresholds: { lowStock, expiryWarningDays }` leídos con `resolveSettings(findGlobal("settings"))` (F-018). Solo lectura, mismo control de acceso.
3. **`StockPanel`** reescrito: tarjetas de resumen (CA-7), tabla de lotes con etiqueta de caducidad y botones por fila (CA-6), formulario **Mover stock** (CA-1…CA-5) con Añadir/Quitar como `radio` nativos con aspecto de interruptor, e historial sin cambios. Se mantiene el comportamiento de Enter y el foco al primer error de F-013.
4. **Iconos** `src/components/admin/icons.tsx`: un `<AdminIcon name>` con trazos SVG propios (24×24, `aria-hidden`), sin dependencias.
5. **Listado de variantes** (CA-10): `Cell` propio para `stockAvailable` (`src/components/admin/StockCell.tsx`), componente de servidor, con etiqueta de color. El umbral sale de `getSettings()` (cacheado), ver D-2.
6. **Menú e inicio** (CA-8, CA-9): solo CSS en `custom.scss`. Payload pone `id="nav-<slug>"`, `id="nav-global-<slug>"` en los enlaces y la clase `card-<slug>` en las tarjetas; cada uno recibe `--sj-icon` (SVG en data URI pintado con `mask`) y `--sj-tone` (color del grupo). Los grupos se marcan con `:has()`. Productos, Variantes, Categorías, Colecciones y Fotos reciben `admin.group: "Catálogo"`; Usuarios, `"Sistema"`.
7. **Paleta** (variables `--sj-tone-*` en `:root` y `[data-theme=dark]`), con contraste medido: texto ≥ 4,5:1 sobre fondos claros (#fff, #f5f5f5, #ebebeb) y oscuros (#141414, #222, #2f2f2f), también dentro de las etiquetas tintadas al 14 %.

| Tono | Claro | Oscuro |
|---|---|---|
| Catálogo | #256628 | #7cc884 |
| Ventas | #1d5fa8 | #7fb2ec |
| Tienda | #8a3fa0 | #d09be0 |
| Sistema | #55606e | #a9b3bf |
| Bien | #19662f | #6fd08f |
| Aviso | #7a4e00 | #f0b24a |
| Mal | #b3261e | #ff8a80 |

## Decisiones
- **D-1** Sin endpoint nuevo «mover stock»: reutilizar `receive` y `adjust` mantiene una sola ruta de escritura ya probada. Coste: dos rutas en el cliente, cubiertas por `moveRequest`.
- **D-2** La celda del listado es un componente de servidor y lee el umbral con `getSettings()`, que está cacheado hasta que se guarda Configuración: no hay una consulta por fila.
- **D-3** Iconos en CSS (`mask`) para el menú y el inicio en lugar de reemplazar el `Nav` de Payload: cero JavaScript, sin tocar componentes de Payload ni parches nuevos.

## Constitución
- I: no toca la tienda pública; Lighthouse no cambia.
- II: radios nativos, `fieldset`/`legend`, iconos `aria-hidden` con texto siempre al lado, contrastes medidos, axe en E2E.
- IV: sin cambios en la escritura de stock; mismas transacciones y movimientos.
- V: unitarias al 100 % de ramas en `move.ts`; E2E de cada CA con su ID.
- VII: sin dependencias nuevas.
- VIII: panel en español; código en inglés.
- IX: los componentes de cliente ya existían (`StockPanel`); `StockCell` y los iconos son de servidor o sin estado.

## Hallazgos durante la implementación
- El inicio del panel (Payload 3.93) tenía dos fallos de axe que ninguna prueba auditaba: el selector del «Panel de Control» sin nombre y su flecha `aria-hidden` enfocable (corregidos en `AccessibleControls`), y los botones «Crear …» de las tarjetas por debajo de 24 px en móvil (CSS).
- El campo con error del bloque Stock no se marcaba en rojo por una clase CSS mal concatenada (faltaba un espacio); corregido.

## Riesgos
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| Un admin manda una salida con el signo equivocado | Media | La cantidad siempre es positiva y el modo pone el signo; el servidor sigue rechazando dejar un lote bajo 0 |
| Selectores CSS de Payload (`#nav-*`, `.card-*`) cambian en una actualización | Baja | Solo se pierden los iconos, nada se rompe; E2E comprueba que el icono existe |
| Mover colecciones de grupo confunde a quien ya conocía el menú | Baja | Los nombres no cambian; el grupo ahora tiene color e icono |
