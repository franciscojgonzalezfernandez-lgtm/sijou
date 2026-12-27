# F-026 — Diseño visual de la tienda

| Campo | Valor |
|---|---|
| Estado | En revisión (27-12-2026) |
| Prioridad | P0 |
| Requisitos PRD | RNF-01, RNF-03; F-024 CA-1 (artículos recientes) y CA-7 (efectos de scroll en la portada) |
| Depende de | F-004, F-021, F-022, F-024, F-025, N-04 |

## Contexto
La tienda ya usa los colores, las letras y el movimiento «Brisa» de la marca, pero cada página se construyó pensando en su función. Revisadas el 27-12-2026 en móvil y en escritorio, esto es lo que le falta para transmitir el «lujo sereno y natural» de la [guía de marca](../../docs/brand/README.md):

- **Portada:** sin contenido publicado es una sola pantalla, sin ningún producto. Los bloques del panel existen, pero no tienen una composición propia ni los efectos de scroll que pide F-024.
- **Listados:** título, subcategorías y productos van uno detrás de otro con el mismo peso; la categoría no tiene foto ni presentación. Los precios de una misma fila quedan a distinta altura según lo que ocupe el nombre.
- **Ficha:** el precio pesa lo mismo que el resto del texto; la disponibilidad y la referencia compiten con él. Los apartados desplegables no muestran que se abren. Queda un hueco vacío bajo el botón de compra y nada invita a seguir por la tienda.
- **Ofertas:** es una lista distinta del resto de listados y no parece de la misma tienda.
- **Sin foto:** un rectángulo gris vacío.
- **Carrito vacío, 404 y listados vacíos:** una frase y un enlace.
- **Cabecera:** el buscador de escritorio no dice para qué sirve, y con muchas categorías el menú ocupa varias líneas.
- **Pie:** solo contacto y avisos legales; no presenta la marca.
- **Botones en forma de píldora** en los tamaños, que la guía de marca descarta.

## Historias de usuario
- **HU-1** Como visitante, quiero que la tienda transmita calma, oficio y calidad desde la primera pantalla, para confiar en lo que compro.
- **HU-2** Como visitante, quiero que lo importante de cada página (el producto, su precio, cómo comprarlo) destaque sin esfuerzo.
- **HU-3** Como visitante, quiero que una página sin resultados o que no existe me ayude a seguir.
- **HU-4** Como administradora, quiero que la portada, las categorías y los productos queden bien compuestos con las fotos que suba, sin retocarlas a medida.

## Criterios de aceptación
- **CA-1 Portada.** Los bloques se leen como una sola composición: el banner con su foto, los productos y los textos con imagen alternan ritmo y espacio. Sin portada publicada, bajo el «hero» actual aparecen los productos destacados, si los hay.
- **CA-2 Efectos de scroll.** Las fotos y ramas de la portada se desplazan con suavidad a distinta velocidad que el texto (cumple F-024 CA-7). El texto nunca se funde. Nada se mueve con movimiento reducido ni con ahorro de datos, y en un navegador sin soporte la portada se ve completa y quieta.
- **CA-3 Listados.** La cabecera de categoría y colección presenta título, texto y, si la tiene, la foto que ya se puede subir en el panel; las subcategorías son accesos visibles. En una misma fila, los precios quedan alineados aunque los nombres ocupen distintas líneas.
- **CA-4 Tarjeta de producto.** La misma tarjeta en portada, listados, búsqueda, favoritos y ofertas. En ofertas añade la fecha de caducidad, las unidades y el botón de compra.
- **CA-5 Ficha.** El orden de peso es nombre, precio, elección y compra; disponibilidad y referencia son secundarias. Los apartados muestran que se abren y se cierran. En el móvil, el botón de compra se alcanza sin tener que buscarlo. Al final se proponen otros productos de la misma categoría, si hay disponibles.
- **CA-6 Fotos.** Todas las fotos de producto se ven sobre el mismo fondo y con la misma proporción, sin recortar el producto. Un producto sin foto muestra la rama de la marca, nunca un hueco vacío.
- **CA-7 Estados vacíos y errores.** Carrito vacío, búsqueda sin resultados, listado sin productos, 404 y error tienen un dibujo de la marca, una frase en su tono y una acción clara para seguir.
- **CA-8 Cabecera y pie.** El buscador dice qué se puede buscar. En escritorio el menú ocupa una sola línea y lo que no cabe se agrupa. El pie presenta la marca con su logotipo y una frase, además de lo que ya tiene.
- **CA-9 Formas.** Esquinas de 2 a 4 px, bordes finos y casi sin sombras, también en los tamaños de la ficha. Los únicos círculos son los botones de solo icono.
- **CA-10 Artículos recientes.** La administradora puede añadir a la portada un bloque con los últimos artículos del blog. Sin artículos visibles, el bloque no aparece. (Pendiente de F-024 CA-1: se dejó para F-051 y no se hizo.)
- **CA-11 Calidad.** Lighthouse ≥ 84 en Rendimiento y ≥ 90 en el resto; cada página pública sigue por debajo de 240 kB de JavaScript; CLS < 0,1; WCAG 2.2 AA sin violaciones de axe; nada se corta ni se solapa a 320 px de ancho ni con el texto al 200 %, en los 3 idiomas.

## Estrategia de pruebas
- Unitarias: qué productos se proponen en la ficha y qué cabe en el menú.
- E2E: cada plantilla en móvil y escritorio con axe; alineación de precios (CA-3); producto sin foto (CA-6); cada estado vacío (CA-7); bloque del blog con y sin artículos (CA-10); 320 px y texto al 200 % (CA-11); movimiento reducido (CA-2).
- Lighthouse: antes y después de cada parte.
- Revisión visual del responsable con capturas en cada PR.

## Casos límite y errores
- Foto vertical, horizontal o con el fondo de otro color: se ajusta sin recortar el producto.
- Nombre de producto muy largo en alemán: pasa de línea, no se corta.
- Categoría sin foto, sin texto o con una sola subcategoría: no deja huecos.
- Los productos propuestos en la ficha que se agotan o se archivan desaparecen.

## Fuera de alcance
- Hacer o retocar las fotos de producto (N-04, clienta).
- Cambiar la paleta, las letras o el logotipo.
- Rediseñar el panel, los emails, la cuenta y el pago más allá de lo que heredan de los componentes comunes.
- Recomendaciones según lo que ha visto cada cliente.

## Dudas
- [DUDA: ¿los productos propuestos al final de la ficha salen solos de la misma categoría, o los elige la administradora? Propuesta: solos, sin trabajo en el panel.]
