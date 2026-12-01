# F-017 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (01-12-2026, PR #55) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-017-promociones` |

## Resumen técnico
Una colección nueva, **Promociones**, en el panel (grupo «Ventas»). El cálculo del precio final es una **función pura** en `src/domain/promotions/`: recibe la variante, sus categorías y colecciones, las promociones activas y la hora, y devuelve el precio final, el precio tachado, el porcentaje y la promoción aplicada. Está cubierta al 100 % de ramas (constitución V).

La tienda no cambia de forma: `cardPrice` (F-021) y la ficha (F-022) pasan a recibir el precio ya calculado, y el componente `Price` añade el porcentaje. Todo sigue siendo HTML del servidor y **no se añade JavaScript** a la tienda.

Lo difícil es la **caché**: una promoción empieza y acaba sin que nadie guarde nada. La lista de promociones activas se cachea **solo hasta el siguiente inicio o fin** de alguna promoción (ver D-3), y las páginas que la usan heredan esa duración.

Los **códigos de descuento** (CA-8) son solo modelo de datos: dos colecciones ocultas en el panel, sin lógica.

## Modelo de datos

### Colección `promotions` (CA-1)
| Campo | Tipo | Notas |
|---|---|---|
| `name` | texto, obligatorio | Nombre interno, no se ve en la tienda. |
| `type` | select: `percentage`, `fixed` | «Porcentaje» o «Importe fijo». |
| `value` | número, obligatorio | Porcentaje: mayor que 0 y como máximo 100, hasta 2 decimales. Importe fijo: CHF mayor que 0, hasta 2 decimales (`isValidPrice`). |
| `products` | relación con productos, varios | Alcance. |
| `categories` | relación con categorías, varias | Alcance; incluye sus subcategorías (D-2). |
| `collections` | relación con colecciones, varias | Alcance. |
| `startsAt`, `endsAt` | fecha y hora, obligatorias | Se guardan en UTC y se editan en hora de Zúrich con `ZurichDateTime` (F-012). |
| `active` | casilla | Por defecto, activa. |

- **Validación (casos límite):** el fin tiene que ser posterior al inicio, y el alcance necesita al menos un producto, una categoría o una colección. Los mensajes están en español, como el resto del panel.
- **Auditoría (F-018):** la colección se añade a las entidades auditadas.
- **Caché:** guardar o borrar una promoción expira la etiqueta `promotions` (D-3).
- Migración `add_promotions`.

### Códigos de descuento (CA-8)
- **`discount-codes`:** código (único, en mayúsculas), tipo, valor y alcance (los mismos campos que una promoción), máximo de usos, usos por cliente, solo primera compra, caducidad y activo.
- **`discount-code-uses`:** código, cliente, pedido y fecha. Cliente y pedido son texto por ahora, porque los clientes (F-007) y los pedidos (F-033) todavía no existen. F-101 los convierte en relaciones.
- Las dos van **ocultas en el panel** y su acceso por la API está cerrado (`access` devuelve `false`): no hay interfaz ni lógica en el MVP. Entran en la misma migración.

### Línea de pedido (CA-7)
Los pedidos llegan con F-033. Este plan fija **qué guarda cada línea**, para que F-033 lo copie tal cual de `linePrice()`:
- precio original;
- precio tachado;
- descuento en CHF;
- ID y nombre de la promoción.

Así el pedido no depende de que la promoción siga existiendo.

## Reglas del precio (`src/domain/promotions/price.ts`)
- **`activePromotions(promos, now)`** devuelve las promociones que están activas y cumplen `startsAt ≤ now < endsAt` (CA-2). El fin es exclusivo: a las 18:00 en punto ya no se aplica.
- **`applies(promo, target)`**: la promoción alcanza la variante si su producto está en `products`, si alguna de sus categorías o de sus categorías antecesoras está en `categories` (D-2), o si alguna de sus colecciones está en `collections`. Un producto archivado no recibe precio rebajado, aunque esté en el alcance (caso límite).
- **`discounted(price, promo)`**:
  - porcentaje: `precio × (1 − valor/100)`;
  - importe fijo: `precio − valor`.

  El resultado se redondea al múltiplo de 0,05 CHF más cercano y nunca baja de 0,00 (CA-4). Se calcula en céntimos enteros, como `toRappen` (constitución IV).
- **`bestPrice(variant, promos, now)`**: de todas las promociones que la alcanzan, gana la que da el precio más bajo; no se acumulan (CA-3). Si dos empatan, gana la que acaba antes, y si siguen empatadas, la de ID menor, para que el resultado sea siempre el mismo. Si con el redondeo el precio no baja, no hay rebaja: no se muestra precio tachado.
- **Precio tachado (CA-9):** el mayor entre el precio normal y el precio «antes» manual de F-011, si lo hay.
- **Porcentaje (CA-5):** `(tachado − final) / tachado`, redondeado al entero más cercano. Se calcula sobre el precio tachado, que es el que ve el cliente (D-4).

## Tienda (CA-5)
- **`cardPrice`** (listados) y la ficha usan el precio final de cada variante. La tarjeta sigue mostrando el de la variante más barata (ahora la más barata *después* de la rebaja), con «Desde» si hay varios precios.
- **`Price`** añade el porcentaje («−20 %») junto al precio tachado, visible y oculto para el lector de pantalla. El lector recibe una sola frase, como ahora: «Antes 29,90 CHF, ahora 23,90 CHF, 20 % de descuento». Los textos nuevos van en los mensajes de next-intl (es, en, de).
- **El precio por unidad** (PAngV, L-05) se calcula sobre el precio final.
- **Ofertas** (`/offers`) no cambia: es la página de F-014 para lotes próximos a caducar.
- **Carrito:** el carrito de verdad llega con F-030, que usará `linePrice()` (D-1).

## Servidor (CA-6)
- **`src/lib/promotions.ts`**, con dos funciones:
  - `getActivePromotions()`: `"use cache"`, etiqueta `promotions`, y duración hasta el siguiente inicio o fin (D-3).
  - `linePrice(variantId, now)`: lee la variante, su producto, sus categorías y colecciones y las promociones, **sin caché**, y devuelve el precio de `bestPrice`. Es la función que llamarán el carrito (F-030), el checkout (F-032) y el webhook (F-033) para recalcular en el servidor justo antes de cobrar.
- `src/lib/catalog.ts` y `src/lib/listing.ts` llaman a `getActivePromotions()` y pasan el resultado a las funciones de precio.

## Decisiones (para aprobar)
- **D-1 (propuesta: CA-6 y CA-7 se completan con F-032 y F-033):** el checkout y los pedidos aún no existen. F-017 deja hecha y probada `linePrice()`, que da el precio y los datos de la línea, y la spec de F-032 y F-033 ya obliga a recalcular. La parte del E2E de la spec que dice «checkout con el precio rebajado» se hace en F-032. En F-017 el E2E comprueba la ficha y el listado. *Alternativa:* esperar a F-032 para hacer F-017 entero, lo que retrasa ver precios rebajados en la tienda.
- **D-2 (propuesta: una categoría incluye sus subcategorías):** «20 % en Cuidado facial» rebaja también «Cremas de noche», que es lo que espera la clienta (HU-1) y coincide con los listados (F-021 CA-3). *Alternativa:* solo la categoría exacta, lo que obliga a marcar cada subcategoría.
- **D-3 (propuesta: la caché dura hasta el siguiente cambio):** `getActivePromotions()` calcula los segundos que faltan hasta el siguiente `startsAt` o `endsAt` de cualquier promoción activa y los usa como duración con `cacheLife({ revalidate, expire })`: como mínimo 60 s y como máximo 1 hora. Con Cache Components, una caché interna más corta acorta la de la página que la usa, así que listados y fichas se rehacen a la hora del cambio (con hasta 1 minuto de margen) sin escribir nada. Guardar una promoción expira la etiqueta al momento. *Alternativa:* bajar todos los listados a `cacheLife("minutes")`, que es más simple pero hace más consultas a la base de datos en todo momento.
- **D-4 (propuesta: porcentaje sobre el precio tachado):** si hay un precio «antes» manual de 40 CHF, un precio de 30 CHF y un 10 % de promoción, se muestra «40 tachado, 27, −33 %», porque es la comparación que ve el cliente. *Alternativa:* mostrar el porcentaje de la promoción (−10 %), que no cuadra con los dos precios en pantalla.
- **D-5 (propuesta: grupo nuevo «Ventas» en el panel):** las promociones van en un grupo «Ventas» del menú del panel, donde F-031 (envíos) y F-040 (pedidos) añadirán lo suyo. *Alternativa:* dentro de «Catálogo».

## Componentes de interfaz
- **Panel:** solo campos que ya existen (`ZurichDateTime`, `NativeSelect`, `CheckboxRelationship`). Se comprueba con axe, como el resto del panel.
- **Tienda:** `Price` con el porcentaje. **No hay islas de cliente nuevas.** La isla `VariantPicker` (F-022) ya recibe el bloque de precio de cada variante pintado por el servidor, así que no cambia.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse:** no se añade JavaScript ni librerías, solo unos pocos caracteres de HTML por precio. Lighthouse CI corre sobre ficha, listados y demostración.
- [x] **II. Accesibilidad:** una sola frase para el lector («antes X, ahora Y, Z % de descuento»), el precio tachado es `<s>`, y hay axe en el E2E y en el panel.
- [x] **III. SEO e i18n:** textos en next-intl (es, en, de). El precio de los datos estructurados (F-025) será el final.
- [x] **IV. Integridad:** se calcula en céntimos enteros y en el servidor; `linePrice()` relee sin caché antes de cobrar. No toca el stock.
- [x] **V. Pruebas:** 100 % de ramas en `src/domain/promotions` (fechas límite en Zúrich, también con el cambio de hora, redondeo, mínimo 0, empates, alcance por subcategoría, archivado). Integración de `linePrice()` con Postgres real. E2E: crear un 20 % en una categoría que empieza en 1 minuto, ver el precio normal y después el rebajado en la ficha y el listado, en móvil y escritorio, con axe.
- [x] **VI. Seguridad:** solo administradores crean promociones (acceso en el servidor). Los códigos quedan cerrados a la API.
- [x] **VII. Simplicidad:** una colección y funciones puras. Los códigos son solo esquema.
- [x] **VIII. Idioma:** panel en español; tienda en es, en, de.
- [x] **IX. Servidor primero:** ningún componente de cliente nuevo.

## Riesgos
- **La caché que hereda la duración (D-3)** depende de cómo Next propaga `cacheLife` entre cachés anidadas. Se prueba primero en el E2E con una promoción que empieza en 1 minuto. Si no funcionara, el plan B es la alternativa de D-3.
- **Lighthouse:** el porcentaje añade texto al bloque de precio. Se vigila el CLS de la tarjeta.
- **Datos de demostración (F-008):** conviene añadir una promoción de demostración, para que se vea en producción. Se hace en este PR si se aprueba, con un estado nuevo en `missingStates` («promotion:active»).

## Notas de la implementación
- **Reglas:** `src/domain/promotions/price.ts` (`promotedPrice`, `secondsToNextChange`), al 100 % de ramas. Las subcategorías se resuelven con `withAncestors` (`src/domain/catalog/tree.ts`).
- **Caché (D-3), corrección sobre el plan:** con Cache Components, un `cacheLife` explícito en la caché de fuera manda sobre el de las de dentro, así que la duración no se hereda. Cada listado y cada ficha llaman a `promotionsForPage()` (`src/lib/promotions.ts`), que pone la etiqueta `promotions` y su propio `cacheLife` con `revalidate` = segundos hasta el siguiente inicio o fin (entre 60 s y 1 hora) y `expire` de 1 día. Por eso la primera visita después del cambio puede recibir todavía la página anterior mientras se rehace; la siguiente ya ve el precio nuevo. El checkout no depende de esto: `linePrice()` lee sin caché (CA-6).
- **Panel:** colección «Promociones» en el grupo «Ventas»; la validación (fin anterior al inicio, valor, alcance vacío) está en `beforeValidate` y se prueba en integración y en el E2E.
- **Códigos (CA-8):** `discount-codes` y `discount-code-uses`, ocultas y cerradas a la API.
- **Demostración (F-008):** promoción «Demo · 20 % en la sal de baño», que empezó el 01-11-2026 y acaba a un año vista (se mueve solo cuando queda a menos de 300 días). Se borra con `pnpm demo --remove`. Nuevo estado `promotion:active` en `missingStates`.
- **E2E:** `e2e/promotions.spec.ts`. Los constructores de catálogo de `listing.spec.ts` pasan a `e2e/catalog-helpers.ts` para compartirlos.
