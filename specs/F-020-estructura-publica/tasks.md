# F-020 — Tareas

Rama `feat/F-020-estructura-publica`. Plan aprobado el 28-11-2026. Hecha el 29-11-2026.

- [x] T1 `buildMenu` en `src/domain/catalog/menu.ts` y `src/lib/cart-count.ts`, con pruebas (100 % en el dominio). (CA-3, CA-8)
- [x] T2 Comprobar al empezar el 404 de `/de/no-existe` en el primer acceso sin caché (D-5) y medir el JavaScript inicial actual del inicio.
- [x] T3 Rutas nuevas en `routing.ts` (productos, destacados, ofertas, búsqueda, cuenta, carrito) y mensajes en es, en, de.
- [x] T4 Casilla `showInMenu` en colecciones, `featuredCollection` en Configuración y migración `…_public_structure`. (CA-3, D-1, D-2)
- [x] T5 `getMenu(locale)` en caché y `PageShell` con cabecera y pie; todas las páginas públicas lo usan. (CA-1, CA-4, CA-6)
- [x] T6 [P] `MobileMenu` (panel sobre `Dialog`) y desplegables de escritorio con Popover API. (CA-2, CA-3, HU-1)
- [x] T7 [P] `CartCount` con región viva. (CA-8)
- [x] T8 Páginas mínimas: todos los productos, destacados, ofertas, búsqueda, cuenta y carrito (`noindex` las tres últimas). (D-1, D-4)
- [x] T9 404 con búsqueda, `error.tsx`, `global-error.tsx` y `/catalog/error`. (CA-5)
- [x] T10 E2E `e2e/layout.spec.ts` en escritorio y móvil, con axe. (CA-1…CA-8)
- [x] T11 Lighthouse: URLs nuevas en los 3 idiomas y aserción `resource-summary:script:size`. (CA-7)
- [x] T12 Al terminar: spec y plan a "Hecha"/"Implementado", BACKLOG ✅.
