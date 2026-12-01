# F-017 — Tareas

Plan aprobado el 30-11-2026. `[P]` = se puede hacer en paralelo.

- [x] **T1** Reglas del precio en `src/domain/promotions/price.ts` (activas, alcance con subcategorías, rebaja, redondeo a 0,05, mínimo 0, mejor promoción, empates, tachado, porcentaje) con pruebas al 100 % de ramas. CA-2, CA-3, CA-4, CA-9, D-2, D-4.
- [x] **T2** Duración de la caché hasta el siguiente cambio (`secondsToNextChange`), pura y probada. D-3.
- [x] **T3** [P] Colección `promotions` (grupo «Ventas», validación de fechas, valor y alcance, auditoría, expira la etiqueta `promotions`). CA-1, casos límite, D-5.
- [x] **T4** [P] Colecciones ocultas `discount-codes` y `discount-code-uses`, cerradas a la API. CA-8.
- [x] **T5** Migración `add_promotions` (3 tablas + entidad auditada nueva).
- [x] **T6** `src/lib/promotions.ts`: `getActivePromotions()` con caché hasta el siguiente cambio, y `linePrice()` sin caché. CA-6 (parte servidor), CA-7 (datos de la línea), D-1.
- [x] **T7** Listados y ficha con el precio final; `Price` con el porcentaje y la frase accesible; mensajes es, en, de. CA-5.
- [x] **T8** Promoción de demostración (F-008) con el estado `promotion:active`.
- [x] **T9** Integración (Postgres real) de `linePrice()`.
- [x] **T10** E2E: 20 % en una categoría que empieza en 1 minuto → precio normal → precio rebajado en ficha y listado, con axe; panel: fin anterior al inicio rechazado. CA-1, CA-2, CA-5.
