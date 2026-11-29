# F-021 — Tareas

Rama `feat/F-021-listados`. Se empiezan al aprobar el plan.

- [ ] T1 Dominio puro `src/domain/catalog/listing.ts`: `cardPrice`, `stockBadge`, `categoryScope`, `parsePage`, `pageCount`, con pruebas al 100 %. (CA-3, CA-4, CA-6)
- [ ] T2 Campo `publishedAt` en productos (hook de primera publicación), migración `…_listings` y palabras de paginación reservadas como slug. (CA-5, D-1, D-2)
- [ ] T3 Etiqueta `stock` expirada en `receiveLot`, `adjustLot` y `consume`, con prueba de integración. (CA-8, D-3)
- [ ] T4 `src/lib/listing.ts`: las cuatro lecturas paginadas con `"use cache"`, `catalog` + `stock` y `cacheLife("hours")`. (CA-3, CA-5, CA-5b, CA-8)
- [ ] T5 [P] `Price`, `ProductCard`, `ProductGrid`, `Pagination` y `ListingPage` (Server Components), con mensajes en es, en, de. (CA-2, CA-4, CA-6)
- [ ] T6 Rutas de paginación en `routing.ts`, páginas de categoría, colección, Todos los productos y Destacados, filtro del proxy, canonical y `hreflang` por página, `noindex` en vacíos. (CA-1, CA-2, CA-6, CA-7)
- [ ] T7 E2E `e2e/listing.spec.ts` en móvil y escritorio, con axe. (CA-1…CA-8)
- [ ] T8 Lighthouse: listados y una página 2 en los 3 idiomas, con datos de ejemplo con foto. (constitución I)
- [ ] T9 Al terminar: spec (CA-4 con el precio por unidad, D-4) y plan a "Hecha"/"Implementado", BACKLOG ✅.
