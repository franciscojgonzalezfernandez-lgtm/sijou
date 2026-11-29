# F-021 — Tareas

Rama `feat/F-021-listados`. Plan aprobado el 29-11-2026. Hecha el 29-11-2026.

- [x] T1 Dominio puro `src/domain/catalog/listing.ts`: `cardPrice`, `stockBadge`, `categoryScope`, `parsePage`, `pageCount`, con pruebas al 100 %. (CA-3, CA-4, CA-6)
- [x] T2 Campo `publishedAt` en productos (hook de primera publicación), migración `…_listings` y palabras de paginación reservadas como slug. (CA-5, D-1, D-2)
- [x] T3 Etiqueta `stock:{producto}` expirada en `receiveLot`, `adjustLot` y `consume`, con prueba de integración. (CA-8, D-3)
- [x] T4 `src/lib/listing.ts`: las cuatro lecturas paginadas con `"use cache"`, `catalog` + `stock:{producto}` y `cacheLife("hours")`. (CA-3, CA-5, CA-5b, CA-8)
- [x] T5 [P] `Price`, `ProductCard`, `ProductGrid`, `Pagination` y `ListingPage` (Server Components), con mensajes en es, en, de. (CA-2, CA-4, CA-6)
- [x] T6 Rutas de paginación en `routing.ts`, páginas de categoría, colección, Todos los productos y Destacados, filtro del proxy, canonical y `hreflang` por página, `noindex` en vacíos. (CA-1, CA-2, CA-6, CA-7)
- [x] T7 E2E `e2e/listing.spec.ts` en móvil y escritorio, con axe. (CA-1…CA-8)
- [x] T8 Lighthouse: listados en los 3 idiomas, con datos de ejemplo con foto (sin página 2: un solo producto de ejemplo). (constitución I)
- [x] T9 Al terminar: spec (CA-4 con el precio por unidad, D-4) y plan a "Hecha"/"Implementado", BACKLOG ✅.
