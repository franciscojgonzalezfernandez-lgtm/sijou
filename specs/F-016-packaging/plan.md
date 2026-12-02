# F-016 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (02-12-2026, PR #66) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-016-packaging` |

## Resumen técnico
Una opción de packaging es un **producto con `kind = "packaging"`**, igual que un pack es un producto con `kind = "pack"` (F-015). Así reutiliza sin código nuevo los textos en 3 idiomas, las fotos con texto alternativo, la auditoría y, sobre todo, **el stock de F-013**: su única variante lleva el SKU y el precio, recibe lotes, se descuenta en FEFO con `consume()` y deja sus `stock_movement` (CA-5). Los avisos de stock bajo de F-014 la cubrirán igual que a cualquier variante.

El packaging **no es parte del catálogo de la tienda**: no tiene ficha, ni categorías, ni aparece en listados, búsqueda o sitemap. Una regla de dominio única decide qué productos llegan a la tienda, y todas las consultas públicas la usan.

F-016 deja hecho y probado el lado del panel y del stock, más las funciones que usarán el carrito, el checkout y el pedido: **qué opciones se ofrecen** (activas y con stock), **cómo se resuelve la opción elegida** (incluido el caso de una opción que se ha desactivado) y **cuánto suma al total**. La parte que ve el cliente (elegir, ver la línea en el resumen y en Stripe, guardarla en el pedido) se conecta y se prueba en F-030, F-032, F-033 y F-040, cuyas specs ya la incluyen (D-1).

## Modelo de datos

### Producto (`products`)
- `kind` gana el valor **`packaging`** («Packaging»). Se elige al crear y no cambia (F-015 D-2).
- **Para el packaging se ocultan** (`admin.condition`): slug, descripción larga, categorías, colecciones, SEO, atributos de variante (`options`), tipo de reposición (`restockType`) y componentes. La descripción corta se muestra con la etiqueta **«Descripción»** (CA-1).
- `normalizePackaging` (`beforeValidate`) vacía en el servidor esos campos si llegan por la API, igual que `normalizePack` hace con los componentes de un producto normal.
- **Activo o inactivo** (CA-1) es el estado del producto (D-3): **Publicado = activo**, Borrador o Archivado = inactivo. «Oculto» no se ofrece para el packaging.
- **Migración** `add_packaging_kind`: `ALTER TYPE enum_products_kind ADD VALUE 'packaging'`. No hay tablas ni columnas nuevas.

### Variante (`variants`)
- El precio de la variante de un packaging **puede ser 0** (CA-1). El de cualquier otra sigue siendo mayor que 0. La validación del campo lee el `kind` del producto; `min` pasa de 0,01 a 0 y la regla real queda en `validate`.

### Lotes y stock
- Sin cambios: `receiveLot()`, `adjustLot()`, `consume()` y `sell()` ya tratan la variante de un packaging como una variante normal. La caducidad del lote ya es opcional.
- Al pagar el pedido, F-033 llama a `sell()` con la variante del packaging, cantidad 1 y la referencia del pedido (CA-5, CA-6), dentro de su transacción.

## Reglas (`src/domain/`)
- **`src/domain/packs/packs.ts`**: `productKinds` añade `packaging`; nuevo `isPackaging(kind)`.
- **`src/domain/products/status.ts`**: `isVisibleInStore(status, kind)` → solo `published` y **no packaging**.
- **`src/domain/products/readiness.ts`**: para un packaging, publicar pide nombre y descripción corta en es/en/de, al menos una foto con texto alternativo en es/en/de, y una variante activa con SKU y precio **≥ 0** (`isValidPrice` con un parámetro `allowZero`). No pide slug, descripción larga ni categoría.
- **`src/domain/packaging/packaging.ts`** (nuevo, 100 % de ramas):
  - **`resolvePackaging(offered, chosenId)`** → `{ kind: "none" }`, `{ kind: "chosen", option }` o `{ kind: "removed" }` cuando la opción elegida ya no se ofrece (desactivada o sin stock): el carrito la quita y avisa (caso límite). Solo admite **un id** (CA-6).
  - **`packagingAmount(choice)`** → el precio en céntimos (`toRappen`), 0 si no hay packaging (CA-3).
  - **`totalWithPackaging(subtotal, choice)`**: suma en céntimos, la prueba unitaria que pide la spec.

## Servidor
- **Un solo filtro para la tienda**: `shopProductWhere` (`status = published` y `kind ≠ packaging`) lo usan la ficha (`catalog.ts`), `getPublishedSlugs`, los listados (`listing.ts`) y la puerta de la ficha (`product-gate.ts`, que devuelve 404 para el slug de un packaging). F-023 (búsqueda) y F-025 (sitemap) lo reutilizarán.
- **«Añadir al carrito»** (`cart-actions.ts`) rechaza la variante de un packaging como «no disponible».
- **Packs** (F-015): el selector de componentes ofrece solo variantes de productos `standard`, y `componentCheck` rechaza en el servidor un packaging: «Un pack solo puede contener productos.»
- **Promociones** (F-017): el ámbito «Productos» no ofrece packaging, y el servidor lo rechaza: «El packaging no lleva promociones.» Su precio es siempre el de la variante.
- **`src/lib/packaging.ts`** (nuevo):
  - **`packagingOptions(locale)`** (`"use cache"`): las opciones activas con stock disponible > 0 (CA-5), con nombre, descripción, primera foto (URL, ancho, alto, texto alternativo) y precio, **ordenadas por precio y después por nombre** (D-4). Etiquetas: `CATALOG_TAG` y el `stockTag` de cada packaging, así que una entrada, un ajuste o una venta las rehace sin código nuevo.
  - **`resolveChosenPackaging(locale, chosenId)`**: `packagingOptions` + `resolvePackaging`, para la revalidación del carrito y del checkout (F-030, F-032 CA-1).

## Panel
- Lista de productos: el filtro por **Tipo** (Producto, Pack, Packaging) ya existe como columna; se añade como filtro rápido.
- La barra lateral de un packaging explica: «Publicado: se ofrece en el carrito si tiene stock. Borrador o Archivado: no se ofrece.»
- La pantalla de lotes y el historial de movimientos no cambian: el packaging aparece con su SKU.

## Decisiones (aprobadas el 02-12-2026)
- **D-1 (propuesta: la parte del cliente se conecta en las features de compra):** el carrito (F-030) es aún una página vacía, y no hay checkout ni pedidos. F-016 entrega el modelo, el panel, el stock, la exclusión de la tienda y las funciones de oferta, resolución y total, probadas con unitarias e integración contra Postgres. Elegir el packaging (CA-2) y verlo en el resumen (CA-3) se hacen y se prueban en F-030; la línea en Stripe (CA-3) en F-032; guardarlo con su precio y descontar su stock al pagar (CA-4, CA-5) en F-033; y mostrarlo destacado en el panel (CA-4) en F-040. Esas specs ya lo incluyen (F-030 CA-5, F-032 CA-1/2, F-033 CA-3, F-040 CA-3/10). El E2E de la spec («caja de regalo → resumen → panel») se completa en F-033/F-040. *Alternativa:* hacer F-030 antes y F-016 entera después, con el selector incluido.
- **D-2 (propuesta: el packaging es un producto de tipo `packaging`):** reutiliza el stock de F-013 entero (lotes, FEFO, movimientos, ajustes con motivo, avisos de F-014) en vez de duplicarlo para una colección aparte, que es lo que exige CA-5. El coste es mantener fuera de la tienda un tipo de producto más, y se resuelve con un único filtro. *Alternativa:* una colección `packaging-options` propia, más clara en el panel, pero con lotes y movimientos que tendrían que apuntar a dos colecciones distintas.
- **D-3 (propuesta: activo = Publicado):** así activar una opción pasa por la misma comprobación de 3 idiomas, foto y precio que publicar un producto, y no hace falta un campo nuevo. *Alternativa:* un interruptor «Activo» propio, que permitiría ofrecer una opción sin textos completos.
- **D-4 (propuesta: orden por precio, de menor a mayor):** la opción más barata primero. *Alternativa:* un campo de orden manual en el panel.
- **D-5 (propuesta: packaging de demostración):** «Demo · Bolsa de algodón» (0 CHF, con stock), «Demo · Caja de regalo» (6,90 CHF, con stock) y «Demo · Cesta» (24,00 CHF, sin stock, para ver que no se ofrece). Nuevo estado `packaging` en `missingStates` (F-008). Se borran con `pnpm demo --remove`. Se verán en la tienda cuando llegue el carrito.

## Componentes de interfaz
Ninguno en la tienda en esta feature (D-1). En el panel solo cambian condiciones, etiquetas y una descripción.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse:** no cambia ninguna plantilla pública. Lighthouse CI sigue pasando por las URL de siempre.
- [x] **II. Accesibilidad:** sin interfaz pública nueva. El selector accesible (radios nativos con foto y texto alternativo) se hará en F-030.
- [x] **III. SEO e i18n:** el packaging no tiene URL pública ni entra en sitemap. Nombre, descripción y texto alternativo de la foto, en es/en/de desde la base de datos.
- [x] **IV. Integridad del dominio:** el stock del packaging solo cambia con las funciones de F-013, en transacción y con `stock_movement`. El precio y la opción elegida se resuelven siempre en el servidor (`resolveChosenPackaging`).
- [x] **V. Pruebas:** unitarias al 100 % de ramas de `src/domain/packaging/` y de los cambios de readiness y estado; integración y E2E abajo.
- [x] **VI. Seguridad:** autorización del panel sin cambios; los rechazos (pack con packaging, promoción sobre packaging, añadir al carrito) se validan en el servidor.
- [x] **VII. Simplicidad:** sin tablas nuevas; un valor de enum y un filtro.

## Pruebas
- **Unitarias:** `resolvePackaging` (ninguno, elegido, desactivado, sin stock, id desconocido), `packagingAmount`, `totalWithPackaging` (CA-3, CA-6); readiness del packaging (precio 0 válido, sin slug ni categoría); `isVisibleInStore` con `kind`.
- **Integración (Postgres real):**
  - `packagingOptions` ofrece solo las opciones publicadas con stock; al despublicar una o agotar su lote deja de ofrecerla (CA-1, CA-5);
  - `sell()` sobre un packaging descuenta 1 en FEFO y deja un movimiento `sale` con la referencia del pedido (CA-5);
  - el slug de un packaging da 404 en la ficha y no sale en `getPublishedSlugs` ni en los listados;
  - un pack no acepta un packaging como componente, una promoción tampoco, y «Añadir al carrito» lo rechaza.
- **E2E (móvil y escritorio, axe):** en el panel, crear un packaging «Caja de regalo»: no se puede publicar sin textos en 3 idiomas y foto; con precio 0 sí; se publica; se le da entrada a un lote y su stock sube; el selector de componentes de un pack no lo ofrece; su URL en la tienda da 404.

## Riesgos y alternativas
- **Un tipo de producto que se cuela en la tienda:** mitigado con un único `shopProductWhere` y pruebas de integración por cada consulta pública. F-023 y F-025 deben usarlo (se anota en sus specs al planificarlas).
- **`ALTER TYPE … ADD VALUE` dentro de la transacción de la migración:** Postgres lo permite desde la versión 12 si el valor no se usa en la misma transacción; la migración no lo usa.
- **Panel algo mezclado** (packaging en la lista de productos): mitigado con el filtro por tipo. Si a la clienta le resulta confuso, una vista guardada «Packaging» se puede añadir más adelante sin tocar el modelo.

## Notas de la implementación
- **Reglas:** `src/domain/packaging/packaging.ts` (`resolvePackaging`, `packagingAmount`, `totalWithPackaging`, `sortPackaging`), al 100 % de ramas. `isPackaging()` en `src/domain/packs/packs.ts`; `isVisibleInStore(status, kind)`; `isValidPrice(precio, { allowZero })`; `publishReadiness` con `packaging: true`.
- **Corrección sobre el plan (filtro de la tienda):** `shopProductWhere` vive en `src/collections/shared.ts` y no en `src/domain/`, porque es un `Where` de Payload y el dominio no depende del framework. Es **tolerante a `kind` vacío** (`kind ≠ packaging` o `kind` sin valor): la columna admite nulos desde F-015. La puerta de la ficha usa `kind IS DISTINCT FROM 'packaging'` por la misma razón.
- **Corrección sobre el plan (panel):** no hay filtro rápido nuevo ni texto en la barra lateral: la explicación («se ofrece en el carrito si está publicado y tiene stock») está en la descripción del campo **Tipo**, y la lista ya filtra por tipo con «Filtros». Además de lo previsto, el packaging **no puede entrar en una colección** (`filterOptions` en `product-collections`).
- **Selectores:** `CheckboxRelationship` y `OrderedRelationship` aceptan `admin.custom.where`, como `NativeRelationship` (F-015): las promociones y las colecciones no ofrecen packaging. El servidor lo rechaza igualmente.
- **Precio 0:** la validación del precio de la variante consulta el `kind` del producto solo cuando el precio es 0. «Generar variantes» acepta 0 para un packaging.
- **Servidor:** `src/lib/packaging.ts`: `offeredPackaging(payload, locale)` (lectura sin caché, para el checkout y el webhook), `packagingOptions(locale)` (con caché: `CATALOG_TAG` y el `stockTag` de cada packaging, como mucho una hora) y `resolveChosenPackaging(payload, locale, id)`.
- **Demostración (D-5):** «Demo · Bolsa de algodón» (0 CHF, 30 u.), «Demo · Caja de regalo» (6,90 CHF, 12 u.) y «Demo · Cesta» (24 CHF, sin stock). Estados nuevos `packaging:offered` y `packaging:soldOut` en `missingStates`; el packaging no cuenta para los estados de la tienda.
- **Pruebas:** `src/lib/packaging.integration.test.ts` (8 pruebas contra Postgres) y `e2e/packaging.spec.ts` (panel, publicación rechazada y después aceptada con precio 0, lote y stock, selector de componentes de un pack, 404 en la tienda).
- **Pendiente en otras features (D-1):** elegirlo y verlo en el resumen (F-030), la línea en Stripe (F-032), guardarlo con su precio y llamar a `sell()` con su variante al pagar (F-033), y mostrarlo destacado en el panel y el albarán (F-040). El E2E de la spec («caja de regalo → resumen → panel») se completa allí.
