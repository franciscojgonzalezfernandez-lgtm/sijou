# F-015 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (01-12-2026, PR #63) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-015-packs` |

## Resumen técnico
Un pack es un **producto con `kind = "pack"`** (CA-1): reutiliza la colección `products` entera (textos, fotos, categorías, SEO, estados, auditoría) y tiene **una sola variante**, sin atributos, que lleva su SKU y su precio. Así todo lo que trabaja con variantes (promociones de F-017, carrito de F-030, líneas de pedido de F-033) sirve para packs sin cambios.

Los componentes son un campo nuevo del producto: una lista de **variante + cantidad** (CA-2). La variante del pack **no tiene lotes**: su stock es una **función pura** del stock de sus componentes (CA-3), en `src/domain/packs/`, al 100 % de ramas.

Vender un pack descuenta cada componente con la función `consume()` de F-013, **en la misma transacción** y en orden FEFO (CA-4). Una función nueva, `sell()`, decide si la variante es normal o de un pack; es la que llamará el webhook de pedido (F-033).

La tienda solo añade a la ficha la lista «Contiene» (CA-5), pintada en el servidor. **No hay JavaScript nuevo.**

## Modelo de datos

### Producto (`products`)
| Campo | Tipo | Notas |
|---|---|---|
| `kind` | select: `standard`, `pack` | «Producto» o «Pack». Por defecto `standard`. **Solo se elige al crear** (D-2). Barra lateral. |
| `components` | array | Visible solo si `kind = pack` (`admin.condition`). |
| `components.variant` | relación con variantes, obligatoria | Solo variantes activas de productos `standard` (`filterOptions`). Se ve como «SKU · producto · valores». |
| `components.quantity` | número entero ≥ 1, obligatorio | Por defecto 1. |

- **Para los packs se ocultan** los atributos de variante (`options`) y el tipo de reposición (`restockType`): un pack tiene una sola variante y no se repone ni se reserva (CA-7).
- **Validación** (`beforeValidate`, mensajes en español):
  - las líneas con la misma variante **se suman en una** antes de guardar (caso límite);
  - al menos 2 unidades en total (CA-2);
  - ningún componente puede ser la variante de un pack (CA-2), aunque llegue por la API saltándose `filterOptions`;
  - un producto `standard` no puede guardar componentes.
- **Publicar un pack** (F-010 CA-2) añade un requisito a `publishReadiness`: componentes válidos (2 unidades o más). El resto de requisitos son los de cualquier producto: textos en 3 idiomas, categoría, foto y una variante activa con SKU y precio. La variante se crea con «Generar variantes», como un producto sin atributos.
- **Migración** `add_packs`: columna `kind` (enum, `standard` por defecto, así los productos actuales no cambian) y tabla `products_components` (`variant_id` con clave foránea).

### Variante (`variants`)
- **Borrar** una variante que es componente de algún pack se rechaza: «Forma parte del pack X: quítala del pack primero». Desactivarla sí se puede (CA-6).

### Lotes y stock (`lots`, `stock_movements`)
- `receiveLot()` **rechaza la variante de un pack**: «Un pack no tiene stock propio: da entrada a sus componentes.» El selector de variante del formulario de lotes no la ofrece.
- Los movimientos de una venta de pack se escriben **en cada componente**, con `reason = sale`, `ref_type = order` y el mismo `ref_id` del pedido. No se añade ninguna columna: el pedido (F-033) ya enlaza la línea del pack con su referencia.

## Reglas (`src/domain/packs/`)
- **`mergeComponents(lines)`**: suma las líneas con la misma variante, en el orden de su primera aparición.
- **`componentErrors(lines, packVariantIds)`**: los errores de CA-2 (menos de 2 unidades, un pack dentro de otro, cantidad no entera o menor que 1).
- **`packStock(components)`**: recibe, por componente, la cantidad en el pack, el stock disponible (el de F-013, sin lotes caducados) y si se puede vender. Devuelve `min(floor(disponible ÷ cantidad))` (CA-3), y **0 si algún componente no se puede vender** (CA-6).
- **`isSellableComponent(variant, product)`**: falso si la variante está desactivada o su producto está archivado (CA-6). Un producto **oculto o en borrador sí cuenta** (D-3).
- **`packTakes(components, quantity)`**: cuánto se descuenta de cada variante al vender `quantity` packs, **ordenado por ID de variante** (D-4).

## Servidor
- **`src/lib/packs.ts`**:
  - **`availabilityOf(payload, variantIds)`**: el stock disponible de un conjunto de variantes, packs incluidos, en **3 consultas** (variantes con sus componentes, estado de los productos de los componentes, lotes con `lotsByVariant`). Devuelve también los **productos de los componentes**, para la caché.
  - **`packContents(payload, productId, locale)`**: las líneas de «Contiene» para la ficha.
- **Ficha y listados** (`src/lib/catalog.ts`, `src/lib/listing.ts`) y **«Añadir al carrito»** (`src/lib/cart-actions.ts`) pasan de `availableStock(lots…)` a `availabilityOf()`. La página de un pack se etiqueta además con el `stockTag` de **cada producto componente**: cuando cambia el stock de un componente (entrada, ajuste, venta) se rehace también el pack, sin escribir nada más (F-021 D-3). Desactivar una variante o archivar un producto ya expira `CATALOG_TAG`.
- **`src/lib/stock.ts`**, función nueva **`sell(payload, { variantId, quantity, refId }, tx?)`** (CA-4):
  - variante normal: `consume()` como hasta ahora;
  - variante de pack: comprueba que todos los componentes se pueden vender y llama a `consume()` por cada uno, con `packTakes()`, **dentro de la misma transacción**, en un punto de guardado (`SAVEPOINT`). Si falta stock de uno, se deshace lo ya descontado de los otros y devuelve `{ ok: false, missing }`: todo o nada, también dentro de la transacción de F-033;
  - al terminar expira el `stockTag` de cada producto tocado (si la transacción es suya; dentro de la de F-033, lo hace F-033 tras el commit, como ya documenta `consume()`).

## Tienda (CA-5)
- **Ficha:** sección «Contiene» bajo la descripción corta: una lista `<ul>` con «2 × Jabón de oliva (100 g)». El nombre enlaza a la ficha del producto **si está publicado**; si está oculto, se muestra sin enlace (D-3). Los textos nuevos («Contiene», el formato de la línea) van en next-intl (es, en, de).
- **Sin selector de variantes**: el pack tiene una sola variante, y la ficha ya trata así a los productos sin atributos.
- **Disponibilidad:** el pack agotado o con un componente no vendible se ve «Agotado», con el mismo componente que cualquier producto (CA-3, CA-6). Sin «Avísame» ni reserva (CA-7): esas features (F-060, F-063) aún no existen y sus specs ya excluyen los packs; este PR deja `isPack()` para que lo usen.
- **Promociones (F-017):** se aplican al pack por su producto, sus categorías o sus colecciones, como a cualquier producto. Una promoción sobre la categoría de un componente **no** rebaja el pack.
- **Datos estructurados** (F-025): un pack será un `Product` más. Se anota en su plan.

## Panel (CA-6)
- **Aviso en la barra lateral** del pack (la lista «Para publicar» de `PublishChecklist`, que ya muestra avisos): «Componente no disponible: SKU (variante desactivada / producto archivado). El pack se ve agotado.»
- **Lista de productos:** columna «Tipo».
- El aviso se calcula en el endpoint `/:id/readiness` que ya existe; no hay componentes de panel nuevos.

## Decisiones (para aprobar)
- **D-1 (propuesta: la compra de punta a punta se prueba en F-033):** el checkout (F-032) y el webhook de pedido (F-033) aún no existen. F-015 deja hecha y probada `sell()`, con **integración contra Postgres real**: vender 2 packs de 3 componentes deja un movimiento por lote en cada componente, en orden FEFO, y si falta uno no se descuenta nada. El E2E de F-015 crea un pack de 3 componentes en el panel, lo ve en la tienda con su stock calculado y su lista «Contiene», y comprueba que al bajar el stock de un componente el pack lo refleja. La parte «comprarlo» del E2E de la spec se hace en F-033, cuyo CA-4 ya incluye los packs. *Alternativa:* esperar a F-033 para hacer F-015 entero.
- **D-2 (propuesta: el tipo se elige al crear y no cambia):** convertir un producto con lotes en pack dejaría stock propio sin sentido, y al revés dejaría un producto sin stock. El campo `kind` es de solo lectura al editar. *Alternativa:* permitir el cambio solo si no hay movimientos de stock, con más casos que probar.
- **D-3 (propuesta: un componente oculto o en borrador sí se vende dentro del pack):** permite, por ejemplo, un tamaño mini que solo se vende en packs. Solo bloquean el pack una variante desactivada o un producto archivado, como dice CA-6. En la ficha, un componente que no está publicado aparece sin enlace. *Alternativa:* exigir que todos los componentes estén publicados.
- **D-4 (propuesta: se bloquean los lotes por orden de ID de variante):** dos ventas a la vez de packs que comparten componentes bloquean las filas en el mismo orden y no pueden quedarse esperándose una a otra (interbloqueo). Dentro de cada variante, el orden ya es el FEFO de F-013.
- **D-5 (propuesta: un pack de demostración):** «Demo · Ritual de baño», con 3 componentes del catálogo de demostración, para verlo en producción y en Lighthouse. Nuevo estado `pack` en `missingStates` (F-008). Se borra con `pnpm demo --remove`.

## Componentes de interfaz
- **Panel:** solo campos que ya existen (`NativeSelect` para el tipo; la relación de variante con el selector por defecto de Payload dentro del array, revisado con axe como el resto del panel). Si el selector por defecto da violaciones de axe, se usa el mismo `NativeSelect` con las opciones filtradas.
- **Tienda:** la sección «Contiene», HTML del servidor. **No hay islas de cliente nuevas.**

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse:** no se añade JavaScript ni librerías; la ficha suma una lista corta de HTML. La ficha del pack de demostración entra en las URL de Lighthouse CI (es, en, de).
- [x] **II. Accesibilidad:** la lista «Contiene» es un `<ul>` con encabezado y enlaces con texto propio. axe en el E2E de la tienda y del panel.
- [x] **III. SEO e i18n:** textos en next-intl (es, en, de) y en la base de datos. La ficha del pack tiene el mismo título, descripción, canonical y `hreflang` que cualquier producto.
- [x] **IV. Integridad:** el pack no tiene stock propio, así que no hay nada que desincronizar. `sell()` descuenta todos los componentes en una sola transacción, con las filas bloqueadas y un `stock_movement` por lote. El stock que ve la tienda se calcula en el servidor.
- [x] **V. Pruebas:** 100 % de ramas en `src/domain/packs` (división con resto, cantidad mayor que el stock, componente desactivado o archivado, líneas repetidas, pack dentro de pack, total menor que 2). Integración con Postgres: validación del pack, `availabilityOf()`, `sell()` (éxito, falta de un componente sin descontar nada, lotes caducados que no cuentan), borrado de una variante componente, `receiveLot()` en un pack. E2E en móvil y escritorio con axe (D-1).
- [x] **VI. Seguridad:** solo administradores crean packs (acceso en el servidor, como el resto de productos).
- [x] **VII. Simplicidad:** un pack es un producto con un campo más; no hay colección nueva ni stock duplicado.
- [x] **VIII. Idioma:** panel en español; tienda en es, en, de.
- [x] **IX. Servidor primero:** ningún componente de cliente nuevo.

## Riesgos y alternativas
- **Rendimiento de listados:** un listado con packs hace 2 consultas más (componentes y estado de sus productos), solo cuando hay packs en la página. Se mide con Lighthouse y en el E2E de listados.
- **Caché:** si la etiqueta de stock de los componentes no llegara a la página del pack, el pack mostraría stock viejo hasta una hora. El E2E lo comprueba bajando el stock de un componente.
- **Selector de variante del panel:** con muchas variantes puede ser largo. Se usa la búsqueda del selector; si hiciera falta, se agrupa por producto en un PR posterior.
- **Alternativa descartada: colección `packs` aparte.** Duplicaría textos, fotos, categorías, SEO, publicación, auditoría, promociones y listados, y el carrito tendría que tratar dos tipos de línea.

## Notas de la implementación
- **Reglas:** `src/domain/packs/packs.ts` (`mergeComponents`, `componentErrors`, `packUnits`, `isSellableComponent`, `packStock`, `packTakes`), al 100 % de ramas.
- **Corrección sobre el plan (CA-2):** al guardar se comprueba que no haya un pack dentro de otro y que las cantidades sean enteras; el **mínimo de 2 unidades se exige al publicar** (requisito nuevo de `publishReadiness`), para que un pack en borrador se pueda guardar a medias, como cualquier producto.
- **Tipo:** `kind` no es obligatorio en el esquema: la columna vale `standard` por defecto, así los productos anteriores no cambian y la API no obliga a mandarlo. Se fija al crear (`access.update` falso). Los campos que se ocultan para los packs (`options`, `restockType`) pierden el `NOT NULL` en la base: Payload no exige un campo oculto por `condition`.
- **Selector de variante:** `NativeRelationship` (select nativo accesible) con una opción nueva, `admin.custom.where`, que deja fuera las variantes desactivadas y las de packs. El servidor valida igualmente.
- **Servidor:** `src/lib/packs.ts` (`componentCheck`, `availabilityOf`, `unsellableComponents`, `packContents`, `sell`). La ficha, los listados, «Añadir al carrito» y la columna de stock de las variantes del panel usan `availabilityOf()`. `sell()` descuenta en un `SAVEPOINT` (transacción anidada de Drizzle).
- **«Agotado» en vez de «Vuelve pronto» (CA-7):** la ficha trata un pack como «edición limitada» para el texto de agotado, porque un pack no promete reposición.
- **Demostración (D-5):** «Demo · Ritual de baño» (2 × sal de baño, 1 × crema de lavanda 30 ml, 1 × bálsamo labial), con 3 unidades por el bálsamo. Estado nuevo `pack` en `missingStates`. `pnpm demo --remove` y la limpieza del E2E borran los packs antes que el resto.
- **Pruebas:** `src/lib/packs.integration.test.ts` (Postgres real) y `e2e/packs.spec.ts` (el panel crea el pack con una variante repetida, la ficha en es y en, el stock que baja con un componente, el componente desactivado y el aviso del panel). El conteo de movimientos de `demo.integration.test.ts` se limita a la demostración, porque las pruebas de packs escriben stock a la vez.
