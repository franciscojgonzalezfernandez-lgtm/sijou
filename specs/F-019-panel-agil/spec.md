# F-019 — Panel ágil: stock en un paso, iconos y colores

| Campo | Valor |
|---|---|
| Estado | Hecha (16-12-2026). Aprobada el 16-12-2026 («Ni me preguntes, dale caña») |
| Prioridad | P0 |
| Requisitos PRD | RF-STK-05/06, RF-ADM-01, RNF-03 |
| Depende de | F-013, F-018 |

## Contexto
Con F-013, para meter stock en una variante el admin tenía que elegir entre dos formularios: **Registrar lote** (lote nuevo) y **Ajustar stock** (lote existente, con la cantidad en negativo para quitar). El responsable lo ve poco intuitivo: hay que pensar en qué formulario toca antes de hacer nada. Además, el panel es muy plano: todos los enlaces del menú y todas las tarjetas del inicio se parecen, y no se distingue de un vistazo qué es catálogo, qué ventas y qué sistema, ni qué variante está agotada.

Esta feature junta las dos acciones de stock en **un solo formulario** y da al panel **iconos y colores** por sección y por estado, para llegar antes a cada cosa.

## Historias de usuario
- **HU-1** Como admin, quiero añadir o quitar stock de una variante desde un único formulario, sin decidir antes si es un lote nuevo o un ajuste, para no perder tiempo.
- **HU-2** Como admin, quiero ver en la cabecera del bloque Stock, con colores, cuánto hay disponible, cuánto está caducado y qué lotes caducan pronto, para saber qué hacer sin leer tablas.
- **HU-3** Como admin, quiero añadir o quitar unidades de un lote concreto desde su fila, con un solo clic que me prepare el formulario.
- **HU-4** Como admin, quiero que cada sección del menú y cada tarjeta del inicio tengan un icono y un color de su grupo (Catálogo, Ventas, Tienda, Sistema), para encontrarlas sin leer.
- **HU-5** Como admin, quiero ver en el listado de variantes el stock con un color (agotado, bajo, bien), para detectar de un vistazo lo que hay que reponer.

## Criterios de aceptación
- **CA-1** El bloque Stock de una variante guardada tiene un único formulario **Mover stock** con una elección **Añadir / Quitar** (por defecto, Añadir). Los formularios «Registrar lote» y «Ajustar stock» ya no existen.
- **CA-2** Con **Añadir**, el campo **Lote** ofrece «Lote nuevo» (elegido por defecto) y los lotes existentes. Con «Lote nuevo» se piden **Código de lote** (obligatorio) y **Caducidad** (opcional), y al guardar se registra el lote con el motivo «Entrada de mercancía». Con un lote existente se suman las unidades a ese lote, con el motivo elegido (por defecto, «Entrada de mercancía»).
- **CA-3** Con **Quitar**, «Lote nuevo» no se ofrece, el lote por defecto es el primero que se vendería (FEFO) con unidades, y el **Motivo** es obligatorio entre Rotura, Regalo, Corrección y Otro.
- **CA-4** La **Cantidad** siempre se escribe en positivo; el signo lo pone Añadir o Quitar. Quitar más de lo que tiene el lote se rechaza con el mensaje de F-013 («El lote solo tiene N unidades.»), y el foco va al campo con el error.
- **CA-5** Las reglas de F-013 siguen igual: «Otro» exige comentario, un código repetido se rechaza, un lote ya caducado pide confirmación («Registrar igualmente»), cada cambio va en transacción y deja su movimiento.
- **CA-6** Cada fila de la tabla de lotes tiene dos botones, **Añadir a «código»** y **Quitar de «código»** (Quitar desactivado si el lote no tiene unidades). Al pulsarlos, el formulario queda en ese modo y ese lote, y el foco va a Cantidad.
- **CA-7** La cabecera del bloque Stock muestra tarjetas con icono y color: **Disponible** (verde; ámbar si es menor o igual que el umbral de stock bajo de Configuración; rojo si es 0), **Caducado** (rojo, solo si hay), **Caduca pronto** (ámbar, unidades de lotes que caducan dentro de los días de aviso de Configuración, solo si hay) y **Lotes** (número de lotes con unidades). En la tabla, la caducidad de cada lote lleva una etiqueta «Caducado» o «Caduca pronto» con su color.
- **CA-8** En el menú lateral, cada colección y cada global visible tiene un icono, y cada grupo un color. Productos, Variantes, Categorías, Colecciones y Fotos pasan al grupo **Catálogo**; Usuarios, al grupo **Sistema**. El grupo «Colecciones» genérico de Payload desaparece.
- **CA-9** En el inicio del panel, cada tarjeta lleva el icono y el color de su colección.
- **CA-10** En el listado de variantes, la columna **Stock** muestra el número dentro de una etiqueta con color e icono: rojo «Agotado» con 0, ámbar con stock bajo, verde en otro caso.
- **CA-11** Nada depende solo del color (WCAG 1.4.1): cada color va con un icono y un texto. Los iconos son decorativos (`aria-hidden`). Contraste ≥ 3:1 en iconos y ≥ 4,5:1 en texto, en tema claro y oscuro. axe sin violaciones en el bloque Stock, el listado de variantes y el inicio del panel, en móvil y escritorio.

## Estrategia de pruebas
- Unitarias (Vitest), 100 % de ramas en `src/domain/stock/move.ts`: qué petición genera cada combinación (añadir a lote nuevo, añadir a lote existente, quitar), lote por defecto en cada modo, motivos de cada modo, tono de un lote (caducado, caduca pronto, normal) y de un total (agotado, bajo, bien), resumen de la cabecera.
- E2E (Playwright, móvil y escritorio, axe): `e2e/stock.spec.ts` reescrito sobre el formulario único (CA-1…CA-7 y los casos de F-013 que siguen valiendo); `e2e/admin.spec.ts` o uno nuevo para el menú con grupos e iconos, el inicio y la etiqueta de stock del listado (CA-8…CA-11).

## Casos límite y errores
- Variante sin lotes: Quitar está desactivado con una pista («Todavía no hay stock que quitar»); Añadir con lote nuevo funciona.
- Variante sin guardar: el bloque sigue diciendo «Guarda la variante para registrar su stock.».
- Cambiar de Añadir a Quitar con «Lote nuevo» elegido: el lote pasa al primero FEFO con unidades.
- Error del servidor en el código o la cantidad: el mensaje sale bajo el campo correcto (lote nuevo → `code`, `quantity`; lote existente → `delta` se muestra en Cantidad).
- Tema oscuro de Payload: los colores cambian a sus variantes claras para mantener el contraste.

## Fuera de alcance
- Mover stock desde la ficha del producto o desde el listado (sigue en la ficha de la variante).
- Cambiar la caducidad o el código de un lote existente (sigue en la colección Lotes).
- Rediseñar el resto de formularios de Payload.

## Dudas
- Ninguna.
