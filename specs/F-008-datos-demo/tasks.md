# F-008 — Tareas

- [ ] T1 Migración `add_demo_key` y campo `demoKey` oculto y de solo lectura en productos, variantes, categorías, colecciones y fotos (D-1; CA-9)
- [ ] T2 [P] `src/domain/demo/catalog.ts`: catálogo declarativo de la tabla del plan, en es, en y de (CA-3…CA-7)
- [ ] T3 [P] `src/domain/demo/coverage.ts`: `missingStates()` y prueba que exige cubrir todos los estados (CA-3…CA-6)
- [ ] T4 [P] `src/domain/demo/diff.ts`: `fieldsToUpdate()` y `lotPlan()` con la ventana de caducidad de D-4 (CA-2, CA-4)
- [ ] T5 Fotos generadas con `sharp` (D-6; CA-5)
- [ ] T6 `src/lib/demo.ts` `seedDemo()`: crear o restaurar solo lo que difiere, y el stock con `receiveLot` y `adjustLot` (CA-1, CA-2, CA-8, CA-9, CA-11)
- [ ] T7 `src/lib/demo.ts` `removeDemo()`: lotes a 0, archivar u ocultar, y borrar lo que no tiene historial (D-5; CA-10)
- [ ] T8 `scripts/demo.ts`, `pnpm demo` y los pasos en `scripts/vercel-build.sh` (CA-1, CA-10)
- [ ] T9 `DEMO_DATA=on` en Vercel (Production y Preview) con el CLI (D-2)
- [ ] T10 Lighthouse: comprobación de la ficha de demostración y `LH_DEMO` en `lighthouserc.cjs` (D-7; CA-12)
- [ ] T11 Pruebas unitarias (Vitest) de `src/domain/demo` al 100 %
- [ ] T12 Pruebas de integración (Postgres real): idempotencia, restauración, datos reales intactos, retirada y movimientos (CA-2, CA-8, CA-9, CA-10)
- [ ] T13 Pruebas E2E (Playwright) de cada estado en la tienda y en el panel, con axe (CA-3…CA-6)
- [ ] T14 Lighthouse ≥ 90 × 4 y axe en el preview; comprobar después del merge que producción tiene el catálogo (CA-1, CA-12)
- [ ] T15 F-072: añadir a su spec apagar `DEMO_DATA` y comprobar la retirada (D-a)
