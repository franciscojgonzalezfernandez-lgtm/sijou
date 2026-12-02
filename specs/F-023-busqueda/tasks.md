# F-023 — Tareas

Plan: [plan.md](./plan.md) (aprobado el 02-12-2026, con D-1 y D-2).

- [x] T1 Dominio `src/domain/search/search.ts`: `normalize`, `tokens`, `isSearchable`, `tolerance`, `wordMatch`, `score`, `rank`, con pruebas al 100 % de ramas y el caso de rendimiento (CA-1, CA-2, CA-3, CA-7, casos límite).
- [x] T2 Servidor `src/lib/search.ts`: `searchIndex(locale)` cacheado con `catalog` (campos, categorías con ancestros visibles, solo productos de la tienda con variante activa), `getSearchListing`, `getSuggestions`. Se exporta `listingPage()` de `src/lib/listing.ts` (CA-1, CA-4, CA-8).
- [x] T3 [P] Página `/{locale}/buscar?q=…&page=N`: resultados con `ProductGrid`, número de resultados, paginación, sin resultados con categorías, consulta corta, `noindex` (CA-4, CA-6).
- [x] T4 [P] Endpoint `GET /api/search/suggest?locale=&q=` con caché de CDN (CA-5, CA-7, D-2).
- [x] T5 Isla `SearchCombobox` dentro de `SearchForm` (cabecera y página): combobox ARIA 1.2, teclado, `aria-live` (CA-5).
- [x] T6 [P] Mensajes en es, en y de.
- [x] T7 Integración `src/lib/search.integration.test.ts` en los 3 idiomas (CA-1, CA-2, CA-8).
- [x] T8 E2E `e2e/search.spec.ts` de CA-1…CA-8 con axe, en móvil y escritorio; los resultados llegan en el HTML del servidor (el formulario `GET` sin JavaScript ya lo cubre F-020).
- [x] T9 Lighthouse: página de búsqueda en la matriz de Lighthouse CI; medir el JS de la isla.
- [x] T10 Docs: spec, plan (notas de la implementación) y BACKLOG.
