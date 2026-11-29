# F-022 — Tareas

Rama `feat/F-022-ficha-producto`. Plan propuesto el 29-11-2026, pendiente de aprobar.

- [ ] T1 Dominio puro `src/domain/products/product-page.ts`: `defaultVariant`, `variantFor`, `availableValues`, `buttonState`, `photosFor`, con pruebas al 100 %. (CA-4, CA-5, CA-7, D-6)
- [ ] T2 `src/lib/product-gate.ts` y su uso en `src/proxy.ts`: 404 real para oculto o inexistente, 301 a la categoría principal para archivado; prueba de integración. (casos límite, D-4)
- [ ] T3 `getProductPage(locale, slug)` en `src/lib/catalog.ts`: variantes activas con precio, "antes", cantidad neta, SKU y stock; opciones con etiquetas; galería con tamaños y variantes; categoría principal. `"use cache"` con `catalog` + `stock:{id}` y `cacheLife("hours")`. (CA-2, CA-6)
- [ ] T4 [P] Server Components `ProductGallery` (scroll-snap, miniaturas, zoom con `<dialog>` e *Invoker Commands*, LCP), `ProductDetails` (`<details>`) y `PurchaseForm`, con mensajes `ProductPage` en es, en, de. (CA-2, CA-3, CA-7, CA-10)
- [ ] T5 Isla `VariantPicker` (≤ 4 kB): cambio de variante, fotos, `?v=` con `replaceState`, región viva, respaldo del zoom. (CA-4, D-2)
- [ ] T6 Server Action `addToCart` (valida variante y cantidad; "El carrito llega pronto" hasta F-030) y página `products/[slug]/page.tsx` con breadcrumbs. (CA-5, CA-8, D-3)
- [ ] T7 E2E `e2e/product-page.spec.ts` en móvil y escritorio, con axe en cada estado. (CA-2…CA-7, casos límite)
- [ ] T8 Lighthouse: ficha en los 3 idiomas, LCP en la foto principal y JavaScript ≤ 200 kB. (CA-10, constitución I y IX)
- [ ] T9 Al terminar: spec (CA-1 con la ruta traducida, CA-8 y CA-9 movidos a F-030 y F-015) y plan a "Hecha"/"Implementado", BACKLOG ✅.
