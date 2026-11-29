# F-008 — Datos de demostración en producción

| Campo | Valor |
|---|---|
| Estado | Aprobada (29-11-2026) |
| Prioridad | P0 |
| Requisitos PRD | — (necesidad del proyecto antes del lanzamiento) |
| Depende de | F-002, F-012, F-013 |

## Contexto
Hasta el lanzamiento, la clienta y el técnico prueban la tienda en producción (`sijou-nu.vercel.app`), pero allí la base de datos está vacía: F-002 CA-7 solo carga datos de prueba en local y en los previews. Así no se ve nada en producción y no se puede comprobar cómo se muestra cada estado de un producto.

Esta feature carga en producción un catálogo de demostración que cubre **todos los estados posibles**, y lo mantiene completo en cada despliegue. Al lanzar la tienda (F-072) se retira. Cambia F-002 CA-7 solo para producción: los previews siguen con sus datos de prueba.

## Historias de usuario
- **HU-1** Como clienta, quiero ver en producción productos en todos los estados para revisar cómo se verá la tienda sin crear nada a mano.
- **HU-2** Como desarrollador, quiero que producción tenga siempre los mismos casos de prueba, aunque alguien los cambie, para comprobar cada feature después del merge.
- **HU-3** Como clienta, quiero que ningún producto de demostración llegue a los clientes reales cuando abramos la tienda.

## Criterios de aceptación
- **CA-1** Cada despliegue en producción carga el catálogo de demostración si el interruptor de demostración está activado. Si está desactivado, no carga nada.
- **CA-2** La carga es idempotente: ejecutarla dos veces no duplica nada. Lo que falte se crea, y los productos de demostración que se hayan cambiado vuelven a su estado definido (D-b).
- **CA-3** Hay al menos un producto de demostración en cada **estado de producto**: borrador, publicado, oculto y archivado (F-010).
- **CA-4** Entre los productos publicados se cubre cada **estado de stock** (F-013, F-021, F-022):
  - con stock de sobra;
  - «Solo quedan X» (5 unidades o menos);
  - agotado de edición limitada;
  - agotado reponible;
  - con varias variantes, donde solo una tiene stock;
  - con un lote que caduca pronto y otro lejano (para F-014).
- **CA-5** Hay variedad de **datos de producto**: uno sin variantes y otros con tamaño, aroma y color (F-011); uno con fotos asignadas a variantes; uno con todos los apartados opcionales (INCI, alérgenos, modo de uso, advertencias, PAO, certificaciones) y otro sin ninguno; uno con cantidad neta (precio por unidad).
- **CA-6** Hay categorías de demostración en 3 niveles, incluida una oculta, una colección visible y otra con «Visible desde» en el futuro (F-012; en F-012 las fechas de visibilidad son de las colecciones, ver plan D-8). El producto archivado tiene una categoría visible, para que redirija (F-022).
- **CA-7** Todos los textos de demostración están completos en es, en y de, y los nombres dejan claro que son de demostración (p. ej. «Demo · Crema de lavanda»). No imitan productos ni marcas reales.
- **CA-8** Las unidades de stock entran con lotes y movimientos de stock, como cualquier entrada real (constitución: stock solo en transacción y con `stock_movement`).
- **CA-9** La carga solo toca datos marcados como de demostración: nunca cambia ni borra productos, categorías o lotes reales.
- **CA-10** Con el interruptor desactivado, un paso de retirada borra todos los datos de demostración (productos, variantes, lotes, fotos, categorías y colecciones). Si un dato de demostración ya está referenciado (p. ej. por un pedido de prueba), se archiva en lugar de borrarse.
- **CA-11** En producción no se crea ningún usuario: la carga de demostración no incluye el administrador de prueba de los previews.
- **CA-12** Lighthouse audita también en producción la ficha de un producto de demostración publicado, una categoría y una colección, mientras haya datos de demostración.

## Estrategia de pruebas
- Unitarias: la definición del catálogo cubre cada estado de CA-3…CA-6 (la prueba falla si falta uno); el marcado de demostración; la decisión de cargar, restaurar o retirar según el interruptor.
- Integración (Postgres real): dos cargas seguidas no duplican; un producto de demostración editado vuelve a su estado; un producto real no cambia; la retirada borra o archiva según CA-10; cada entrada de stock tiene su movimiento.
- E2E (preview con el interruptor activado): cada estado se ve como se espera en la tienda (stock, agotado, 404 del oculto, 301 del archivado) y en el panel.

## Casos límite y errores
- Si la carga falla, el despliegue falla y producción no cambia (como las migraciones, F-002).
- Si alguien crea a mano un producto con el prefijo de demostración pero sin la marca de demostración, la carga no lo toca.
- Los productos de demostración no deben entrar en el sitemap cuando exista (F-025). Hasta F-072 el dominio de Vercel ya es `noindex`.
- Las fotos de demostración son imágenes neutras generadas por el propio proyecto, hasta que lleguen las fotos reales (N-04).

## Fuera de alcance
- Precios de promoción de demostración: los añade F-017 a esta carga cuando existan las promociones. Igual con packs (F-015) y packaging (F-016): cada feature añade sus casos.
- Pedidos y clientes de demostración (F-033, F-034).

## Decisiones (aprobadas con la spec)
- **D-a** El interruptor se apaga en F-072 (puesta en producción), y su retirada (CA-10) se añade a la lista de F-072.
- **D-b** «Siempre» significa que cada despliegue restaura los productos de demostración a su estado definido, aunque se hayan editado en el panel. Para probar cambios a mano sin que se pierdan, se crea un producto normal.

## Dudas
- Ninguna.
