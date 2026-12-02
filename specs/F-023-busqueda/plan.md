# F-023 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (02-12-2026, con D-1 y D-2) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-023-busqueda` |

## Resumen técnico
La búsqueda se hace **en el servidor de la app, sobre un índice en memoria por idioma**, cacheado con `"use cache"` y la etiqueta `catalog`. El índice guarda, de cada producto de la tienda, el texto normalizado de sus campos (nombre, descripción corta, descripción larga, INCI y nombres de sus categorías). Una función pura de dominio puntúa cada producto contra la consulta con **distancia de edición** palabra a palabra (tolera 1-2 letras), ignorando tildes y mayúsculas, y con más peso en el nombre.

La página `/{locale}/buscar?q=…` pinta los resultados con la misma rejilla y tarjeta que los listados (F-021). Las **sugerencias** las da una isla de cliente pequeña (combobox accesible) que pide a un endpoint `GET` con caché de CDN los 5 primeros productos. Sin JavaScript, el formulario `GET` de F-020 sigue funcionando igual.

### D-1. Índice en memoria en lugar de `pg_trgm` + `tsvector` (ADR-08)
ADR-08 proponía la búsqueda nativa de Postgres. Para este catálogo (decenas o pocos cientos de productos) propongo el índice en memoria:

- **CA-2 exacto y comprobable:** «1-2 letras» es justo una distancia de edición ≤ 1 o ≤ 2. Con trigramas, «crma» frente a «crema» da una similitud baja y el umbral sería un ajuste a ojo, distinto por idioma.
- **Sin extensiones ni migraciones** (`pg_trgm`, `unaccent`, columnas `tsvector` por idioma en la tabla de traducciones de Payload, triggers para la descripción en Lexical y los nombres de categoría).
- **CA-7 holgado:** puntuar 1 000 productos es del orden de milisegundos; el índice se construye una vez y se invalida con la misma etiqueta que el resto del catálogo.
- **Una lectura de la base de datos por idioma** cada vez que cambia el catálogo, no una por búsqueda: también ahorra cuota de Neon.

Si el catálogo creciera a miles de productos, se pasa a Postgres (o a Typesense, como ya dice ADR-08) sin tocar la página ni la isla: solo cambia `searchProducts()`. Se actualiza ADR-08 con esta decisión.

### D-2. Excepción a IX: las sugerencias se piden desde el navegador
La constitución IX dice que la parte pública no pide datos desde el navegador. CA-5 (sugerencias mientras se escribe) no se puede cumplir sin una petición. Propongo esta **excepción acotada**, que necesita tu aprobación:

- Un único endpoint `GET`, sin datos personales, con `Cache-Control: public, s-maxage=300, stale-while-revalidate=3600` (lo sirve la CDN de Vercel en la mayoría de los casos).
- Responde solo nombre y URL de hasta 5 productos.
- La isla es pequeña (objetivo ≤ 3 kB comprimido) y no se usa ninguna librería.

## Modelo de datos
- **Sin cambios ni migraciones.**
- Campos que entran en el índice, en el idioma activo: `name`, `shortDescription`, `description` (texto plano del documento Lexical), `inci` y el `name` de cada categoría del producto **y de sus ancestros** (buscar «baño» encuentra lo que está en «Baño › Sales»). Solo categorías visibles.
- Solo productos de la tienda (`shopProductWhere`: publicados y que no son packaging, como pide F-016) **con al menos una variante activa**, igual que los listados (CA-8). Los packs entran.

## Dominio (`src/domain/search/search.ts`, puro)
- `normalize(text)`: minúsculas, NFD sin diacríticos («créma» → «crema», «Öl» → «ol», «ß» → «ss»), todo lo que no es letra o número pasa a espacio. Los caracteres especiales son texto normal (CA de casos límite).
- `tokens(text)`: palabras normalizadas, sin repetir.
- `isSearchable(query)`: al menos 2 caracteres útiles tras normalizar (vacío o 1 carácter no se ejecuta).
- `tolerance(word)`: 0 errores con 1-3 letras, 1 con 4-7, 2 con 8 o más.
- `wordMatch(queryWord, fieldWord)`: igual → 1; la palabra del campo empieza por la de la consulta (≥ 2 letras, para «lav» → «lavanda» en las sugerencias) → 0,9; distancia de Damerau-Levenshtein (con transposición: «lvaanda») dentro de la tolerancia → 0,7 con 1 error, 0,5 con 2; si no, 0. Se compara también contra el prefijo de la misma longitud (± tolerancia) para que «lavnd» encuentre «lavanda».
- `score(entry, queryWords)`: para cada palabra de la consulta, el mejor `wordMatch × peso del campo`. **Todas las palabras tienen que encontrarse en algún campo** (Y lógico). Pesos (CA-3): nombre 8, categoría 4, descripción corta 3, INCI 2, descripción larga 1.
- `rank(entries, query)`: los que tienen puntuación > 0, de mayor a menor; a igualdad, el más nuevo primero y después por nombre.
- Cobertura del 100 % de ramas.

## Servidor (`src/lib/search.ts`)
- `searchIndex(locale)` (`"use cache"`, etiqueta `catalog`, `cacheLife("hours")`): lee con la Local API los productos de la tienda con sus campos de búsqueda y categorías, las variantes activas, y construye las entradas con sus campos ya normalizados y partidos en palabras.
- `searchProducts(locale, query)`: `rank(await searchIndex(locale), query)` → ids ordenados.
- `getSearchListing(locale, query, page)` (`"use cache"`): reutiliza `listingPage()` de `src/lib/listing.ts` (se exporta) con el orden de relevancia: misma tarjeta, precio, promociones, insignias de stock y etiquetas de stock que los listados (CA-4).
- `getSuggestions(locale, query)`: los 5 primeros como `{ name, href }`.

## Rutas, acciones y contratos
- **Página** `/{locale}/buscar|search|suche?q=…&page=N` (la ruta traducida ya existe desde F-020): título «Resultados para «…»», número de resultados, `ProductGrid` y paginación de 24 por página con `?q=…&page=N`. `robots: noindex, follow` (CA-4). Una página fuera de rango vuelve a la 1. La consulta se recorta a 100 caracteres.
- **Sin resultados** (CA-6): mensaje y enlaces a las categorías de primer nivel (lo que ya pinta el marcador de F-020).
- **Consulta vacía o de 1 carácter:** solo el formulario, con un aviso si era de 1 carácter.
- **Endpoint de sugerencias** `GET /api/search/suggest?locale=es&q=lav` (route handler de Next.js fuera de las rutas de Payload; el proxy ya excluye `/api`). Responde `{ products: [{ name, href }] }`, `400` si falta o no vale el idioma, `products: []` con menos de 2 caracteres. Cabeceras de caché de D-2.

## Componentes de interfaz
- **`SearchForm`** (servidor, F-020) sigue siendo un formulario `GET` y ahora envuelve el campo en la isla.
- **`SearchCombobox`** (`"use client"`, isla) — patrón combobox de ARIA 1.2 con lista:
  - `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`; lista `role="listbox"` con `role="option"`.
  - A partir de 2 caracteres, con 150 ms de espera y `AbortController` para cancelar la petición anterior.
  - Flechas arriba y abajo mueven la opción activa; Intro sobre una opción abre el producto; Intro sin opción activa envía el formulario (búsqueda completa); Escape cierra la lista y, pulsado otra vez, vacía el campo; Tab cierra. Clic en una opción abre el producto.
  - Una región `aria-live="polite"` anuncia «5 sugerencias» o «Sin sugerencias».
  - Justificación (IX): la navegación por teclado entre sugerencias no se puede hacer con HTML nativo (`<datalist>` no permite enlaces a productos, ni estilo, ni es accesible de forma fiable en Safari). Peso objetivo ≤ 3 kB comprimido; se mide en el PR.
- Textos nuevos en `messages/{es,en,de}.json` (`Search`, `SearchForm`): número de resultados, sin resultados, consulta corta, anuncios de la lista.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse:** la página de búsqueda (con resultados) entra en la matriz de Lighthouse CI en los 3 idiomas. La isla se carga en la cabecera de todas las páginas: se mide el JS por ruta antes y después (≤ 200 kB) y el Rendimiento de inicio y ficha.
- [x] **II. Accesibilidad AA:** patrón combobox de ARIA 1.2, todo con teclado, anuncios con `aria-live`, foco visible; axe sin violaciones con la lista abierta y cerrada.
- [x] **III. SEO e i18n:** ruta traducida existente, `noindex, follow`, todos los textos en next-intl; la búsqueda usa los textos del idioma activo; el HTML de resultados se renderiza en el servidor.
- [x] **IV. Integridad del dominio:** solo lectura; no toca stock ni dinero. Los precios de la tarjeta salen del mismo código de servidor que los listados.
- [x] **V. Pruebas:** unitarias del dominio al 100 % de ramas; integración del índice contra la base de datos de prueba en los 3 idiomas; E2E de todos los CA en móvil y escritorio con axe.
- [x] **VI. Seguridad y privacidad:** la consulta es texto (nunca SQL); se recorta a 100 caracteres; sin datos personales; el endpoint no guarda nada.
- [x] **VII. Simplicidad:** sin extensiones, sin migraciones, sin dependencias; una función pura y una isla.
- [x] **IX. Servidor primero:** **excepción D-2** (sugerencias pedidas desde el navegador), aprobada por el responsable el 02-12-2026.

## Pruebas
- **Unitarias** (`src/domain/search/search.test.ts`): normalización (tildes, mayúsculas, ß, signos), tolerancia por longitud, prefijo, transposición, Y lógico entre palabras, pesos de CA-3, desempate, consulta vacía o de 1 carácter, inyección (`'; drop table`, `<script>`) tratada como texto. Más un caso de rendimiento: 1 000 entradas sintéticas puntuadas en < 50 ms (CA-7).
- **Integración** (`src/lib/search.integration.test.ts`): productos de prueba en es/en/de; «lavnda», «lavender», «Lavendel», «aloe» (en INCI), por nombre de categoría y de categoría padre; un borrador, un oculto y un packaging no aparecen (CA-8).
- **E2E** (`e2e/search.spec.ts`), con productos creados por la API y borrados al final (`e2e/cleanup.ts`):
  - CA-1: encuentra por descripción corta, larga, INCI y categoría.
  - CA-2: «crema», «créma», «CRMA» dan los mismos resultados.
  - CA-3: el que coincide en el nombre va antes que el que coincide en la descripción.
  - CA-4: URL traducida en los 3 idiomas, tarjeta de listado, `noindex`.
  - CA-5: escribir «lavnda» → sugerencia → flechas → Intro abre el producto; Intro sin opción → resultados; Escape cierra; axe con la lista abierta.
  - CA-6: sin resultados → mensaje y enlaces a categorías.
  - CA-7: p95 de 20 peticiones al endpoint de sugerencias < 300 ms (servidor de producción local).
  - CA-8: un producto en borrador con el mismo nombre no aparece.
  - Sin JavaScript: el formulario lleva a la página de resultados.

## Riesgos y alternativas
- **Memoria y tamaño de la entrada de caché:** con 500 productos y descripciones largas, el índice ronda unos cientos de kB por idioma. Aceptable; si creciera, se guarda solo un resumen de la descripción larga.
- **Índice desactualizado:** se invalida con `catalog` (productos, categorías y colecciones ya la expiran al guardar). El stock no cambia los resultados, solo las insignias, que vienen de `listingPage()` con sus etiquetas.
- **Distancia de edición en palabras cortas:** «sal» no tolera errores (evita que «sal» encuentre «sol»). Se ajusta con las pruebas.
- **Alternativa descartada:** `pg_trgm` + `unaccent` (ver D-1). **Alternativa descartada para CA-5:** Server Action desde la isla (no se puede cachear en la CDN y hace un POST por tecla).

## Notas de la implementación
- **Primero lo exacto (CA-2):** si algún producto encuentra todas las palabras sin errores, solo se muestran esos; los errores de escritura solo se toleran cuando no hay ninguno. Así «bano» encuentra «Baño» y no también «manos», y «crma» sigue encontrando «crema».
- El endpoint de sugerencias está en `src/app/(frontend)/api/search/suggest/route.ts`; `getSuggestions()` devuelve nombre y slug y la ruta construye la URL traducida del producto.
- La isla es `src/components/shell/search-combobox.tsx`. El campo pasa de `searchbox` a `combobox` en la cabecera (escritorio), la página de búsqueda y la 404; en el móvil la cabecera sigue enlazando a la página de búsqueda.
- `plainText()` (texto de todo un documento Lexical) vive en `src/domain/catalog/rich-text.ts`.
- Lighthouse CI audita una página de resultados por idioma con el producto de ejemplo (`SEARCH_PATHS`).
- **Error corregido de paso (fuera de F-023, necesario para sus pruebas):** al guardar un producto **publicado y con fotos**, la comprobación de publicación leía las fotos con `locale: "all"` y dejaba `req.locale` en «all» para el resto del guardado, así que **los cambios de textos en un idioma se perdían sin aviso** (nombre, descripciones, INCI…). `readinessOf()` en `src/collections/Products.ts` ahora restaura el idioma al terminar (`try/finally`). Lo cubre una prueba de integración en `src/lib/search.integration.test.ts`.
