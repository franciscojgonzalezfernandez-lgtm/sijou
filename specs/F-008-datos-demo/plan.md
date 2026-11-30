# F-008 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (30-11-2026) |
| Spec | [spec.md](./spec.md) (aprobada el 29-11-2026) |

## Resumen técnico
Un script `pnpm demo` (y `pnpm demo --remove`) que se ejecuta en el build de Vercel justo después de las migraciones. El catálogo de demostración es **datos puros** en `src/domain/demo/catalog.ts`, y una función pura comprueba que cubre todos los estados de la spec. El script compara cada entidad de demostración con su definición y solo escribe lo que difiere. Así, dos ejecuciones seguidas no cambian nada (CA-2), y el registro de auditoría (F-018) no se llena en cada despliegue.

```
vercel-build.sh
  migrate
  preview → pnpm seed               (igual que hoy: admin de prueba + producto de muestra)
  DEMO_DATA=on → pnpm demo          (crea / restaura, CA-1…CA-9)
  producción y DEMO_DATA≠on → pnpm demo --remove   (CA-10; no hace nada si no hay datos)
  next build
```

## Decisiones

- **D-1 Marca de demostración: campo `demoKey`.** Es un texto único, no traducible, oculto y de solo lectura en el panel, en productos, variantes, categorías, colecciones y fotos. Su valor es una clave estable (`lavender-cream`, `lavender-cream/50ml`…). Sirve para dos cosas:
  - marca la entidad como de demostración (CA-9);
  - permite encontrarla en cada ejecución aunque se le cambie el slug o el nombre (CA-2).

  Un producto creado a mano nunca tiene `demoKey`, aunque su nombre empiece por «Demo» (caso límite). Necesita una migración: 5 columnas `demo_key` con índice único parcial (`WHERE demo_key IS NOT NULL`).
  - *Alternativa descartada:* reconocerlas por el prefijo del SKU o del slug. Un dato real podría usar ese prefijo, y el slug se puede editar.
- **D-2 Interruptor: variable de entorno `DEMO_DATA=on`** en Vercel, en Production y Preview. Yo la doy de alta con el CLI de Vercel; es configuración del proyecto, no un secreto. En local se ejecuta `pnpm demo` a mano. Si la variable no está, el valor por defecto es «apagado». Por eso olvidarla nunca mete datos de demostración en un entorno.
- **D-3 Restaurar solo lo que difiere (D-b de la spec).** Para cada entidad, el script lee lo guardado en los 3 idiomas y lo compara con la definición:
  - textos, estado, opciones, precio y categorías se reescriben si difieren;
  - el stock se corrige con `adjustLot` (motivo «Restauración de la demostración»), que escribe su `stock_movement` (CA-8);
  - una variante, una foto o un lote que se haya borrado se vuelve a crear;
  - un lote de demostración que no esté en la definición se deja a 0 con un ajuste, nunca se borra.
- **D-4 Lote que caduca pronto, relativo a hoy.** El lote «pronto» debe caducar a entre 10 y 40 días de la fecha de Zúrich. Si su caducidad queda fuera de esa ventana, se deja a 0 con un ajuste, y se recibe un lote nuevo `DEMO-SOON-AAAAMMDD` que caduca a 30 días. El lote «lejano» caduca a 2 años.
- **D-5 La retirada archiva lo que tiene historial de stock (CA-10).** La constitución (IV) prohíbe borrar movimientos de stock, y F-013 impide borrar variantes que los tengan. Por eso la retirada (`--remove`):
  1. deja a 0 los lotes de demostración con un ajuste;
  2. **archiva** los productos de demostración (sus variantes quedan inactivas) y oculta las categorías y colecciones de demostración;
  3. borra solo lo que no tiene historial: fotos, categorías y colecciones sin productos reales.

  Lo archivado no se ve en la tienda: el producto archivado redirige a su categoría, que ya está oculta, y acaba en «Todos los productos» (F-022). Si en F-072 se prefiere no dejar ni ese rastro, la alternativa es restaurar la rama `main` de Neon a un punto anterior a F-008. Se decide en F-072.
- **D-6 Fotos generadas al ejecutar.** Son 7 imágenes WebP de 1200×1200, generadas con `sharp`, que ya instala Payload. Se suben como cualquier foto, con el `demoKey` y el texto alternativo en los 3 idiomas. No hay dependencias nuevas ni archivos binarios en el repositorio.
  - **Revisión del 30-11-2026** (las primeras, una silueta plana con «DEMO», no gustaban): cada foto es un bodegón dibujado en SVG con el estilo de marca (`docs/brand`): pared de lino con luz cálida lateral, repisa de piedra, sombra suave, el producto con volumen (tarro, frasco cuentagotas, pastilla, vela encendida, barra, cuenco de sales), etiqueta de papel con la rama del logotipo y ramas de olivo, lavanda seca o cantos rodados. Sin fuentes, para que se dibuje igual en cualquier máquina; la etiqueta lleva «DEMO» pequeño, en trazos. Pesan unos 15 KB (≈ 4 KB a 480 px).
  - **Reemplazo en cada despliegue:** el nombre del archivo lleva una huella del dibujo (`demo-jar-<8 hex>.webp`). Si al ejecutar `pnpm demo` la foto guardada tiene otro nombre, se sustituye el archivo en la misma fila (las galerías siguen apuntando a ella) y el informe la cuenta como restaurada. Si el dibujo no cambia, no se toca nada (CA-2).
- **D-7 Lighthouse en producción (CA-12).** El job `lighthouse (locale)` comprueba antes de auditar si la ficha del producto de demostración responde con 200. Si responde, exporta `LH_DEMO=1`, y `lighthouserc.cjs` añade la ficha, una categoría y una colección de demostración de ese idioma (3 URLs más por job). Cuando se apague el interruptor (F-072) dejan de auditarse solas.
- **D-8 Corrección de la spec (CA-6):** en F-012 las fechas de visibilidad son de las **colecciones**, no de las categorías. CA-6 queda así: categorías en 3 niveles y una oculta; una colección visible y otra con «Visible desde» en el futuro.

## Catálogo de demostración
Todos los nombres empiezan por «Demo ·» en los 3 idiomas (CA-7). Los precios están en CHF.

| `demoKey` | Producto | Estado | Variantes y stock | Cubre |
|---|---|---|---|---|
| `lavender-cream` | Demo · Crema de lavanda | publicado | 30 ml (40 u.), 50 ml (25 u.: lote pronto + lote lejano); cantidad neta | stock de sobra, precio por unidad, fotos por variante, todos los apartados opcionales, lote que caduca pronto (CA-4, CA-5) |
| `lip-balm` | Demo · Bálsamo labial | publicado | sin variantes, 3 u. | «Solo quedan 3» |
| `limited-soap` | Demo · Jabón de edición limitada | publicado, limitada | sin variantes, 0 u. | agotado limitado |
| `body-oil` | Demo · Aceite corporal | publicado, reponible | 100 ml, 0 u. | agotado reponible |
| `candle` | Demo · Vela aromática | publicado | aroma (lavanda, cedro) × color (blanco, gris); solo «cedro/gris» con 8 u. | una sola variante con stock, valores «(agotado)» |
| `bath-salt` | Demo · Sal de baño | publicado | sin variantes, 12 u., sin apartados opcionales | ficha mínima |
| `draft-mask` | Demo · Mascarilla (borrador) | borrador | — | 404 en la tienda, visible en el panel |
| `hidden-serum` | Demo · Sérum (oculto) | oculto | 15 u. | 404 en la tienda |
| `old-scrub` | Demo · Exfoliante (archivado) | archivado | 0 u. | 301 a su categoría visible |

Categorías: «Demo · Cuidado» > «Demo · Rostro» > «Demo · Sérums» (3 niveles), y «Demo · Oculta» (oculta, con `old-scrub` como primera categoría para comprobar el salto a la visible). Colecciones: «Demo · Favoritos» (visible) y «Demo · Temporada» (visible desde dentro de un año).

## Modelo de datos
- Migración `add_demo_key`: columna `demo_key text` con índice único parcial en `products`, `variants`, `categories`, `product_collections` y `media`.
- Campo `demoKey` en las 5 colecciones: `admin.hidden: true`, y el acceso de actualización niega cambios desde la API (`access.update: () => false` a nivel de campo). Solo lo escribe el script, con la Local API y `overrideAccess`.

## Rutas, acciones y contratos
- `src/domain/demo/catalog.ts`: la definición tipada (`DemoProduct`, `DemoCategory`, `DemoCollection`, `DemoLot` con caducidad relativa).
- `src/domain/demo/coverage.ts`: `missingStates(catalog)` devuelve los estados de CA-3…CA-6 que faltan. Hay una prueba que exige una lista vacía.
- `src/domain/demo/diff.ts`: `fieldsToUpdate(stored, wanted)` y `lotPlan(stored, wanted, today)` → crear, ajustar o ninguno. Son funciones puras.
- `src/lib/demo.ts`: `seedDemo(payload)` y `removeDemo(payload)`, con la Local API y las funciones de `src/lib/stock.ts` (nunca SQL directo sobre stock).
- `scripts/demo.ts`: el punto de entrada (`pnpm demo`, `pnpm demo --remove`). Se niega a ejecutarse si `DEMO_DATA` no es `on`, salvo con `--remove`.
- `scripts/vercel-build.sh`: los pasos del resumen.
- `.github/workflows/preview.yml` y `lighthouserc.cjs`: la comprobación de D-7.

## Componentes de interfaz
Ninguno. La tienda y el panel muestran los datos con lo que ya existe.

## Dependencias nuevas
Ninguna (`sharp` ya está, vía Payload).

## Comprobación de la constitución
- [x] **I. Lighthouse:** no cambia ninguna plantilla. Además audita fichas reales en producción (D-7).
- [x] **II. Accesibilidad:** las fotos tienen texto alternativo en los 3 idiomas. axe en el E2E de los estados.
- [x] **III. SEO e i18n:** los textos están en la base de datos y en los 3 idiomas. Fuera del sitemap en F-025 (caso límite). El dominio de Vercel ya es `noindex`.
- [x] **IV. Integridad del dominio:** el stock solo cambia con `receiveLot` y `adjustLot` (transacción + `stock_movement`). La retirada no borra movimientos (D-5).
- [x] **V. Pruebas:** unitarias al 100 % en `src/domain/demo`, integración con Postgres real y E2E de cada estado (ver tareas).
- [x] **VI. Seguridad y privacidad:** no se crea ningún usuario en producción (CA-11), no hay secretos nuevos, y todos los datos son ficticios.
- [x] **VII. Simplicidad:** un único script con datos declarativos, sin interfaz en el panel.

## Riesgos y alternativas
- **Un fallo del script tumba el despliegue de producción.** Es lo que se busca (caso límite: producción no cambia), pero un error en la definición bloquearía los merges. Mitigación: el mismo script corre antes en cada preview, con la misma definición.
- **Tiempo de build:** la primera carga sube 6 fotos (unos segundos). Las siguientes solo leen y comparan.
- **Previews:** también cargan la demostración, para que el E2E la cubra. El producto de muestra de F-010 sigue igual, porque lo usan otras pruebas.
- **El registro de auditoría** anota las restauraciones como hechas por «Sistema». Es correcto y solo pasa cuando alguien cambió un dato de demostración.

## Notas de la implementación
- **Carga:** `seedDemo()` (`src/lib/demo.ts`) recorre fotos, categorías (padres primero), productos (textos → variantes → lotes → galería → estado) y colecciones. Compara por entidad y escribe solo si algo difiere. La segunda ejecución devuelve `{ created: [], updated: [], stock: 0 }` (probado en integración).
- **Regla de publicación:** las escrituras de textos usan el contexto `skipPublishCheck`, que ya existía, porque un producto publicado queda incompleto entre idioma e idioma. El cambio de estado final se hace sin él, así que la regla de publicación sigue validando el resultado.
- **Atributos:** se escribe primero el español (el código del valor sale de su etiqueta, F-011). Después se reescriben inglés y alemán con los `id` de las filas guardadas, para no perder las etiquetas de los otros idiomas.
- **Colección futura:** «Visible desde» solo se mueve cuando queda a menos de 300 días. Si no, cada despliegue lo reescribiría.
- **Fotos:** se dibujan con `sharp` desde SVG, con la palabra DEMO trazada a mano (no depende de fuentes en la máquina de build). Ocupan unos 7 kB cada una.
- **Variable:** `DEMO_DATA=on` dada de alta en Vercel (Production y Preview) el 30-11-2026.
- **E2E** (`e2e/demo.spec.ts`): en los previews el catálogo tiene que existir. En producción y en local se salta si no existe. Así la comprobación de después del merge confirma CA-1 en producción.
