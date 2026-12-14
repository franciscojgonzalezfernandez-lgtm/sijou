# F-028 — Animación estacional elegible desde el panel

| Campo | Valor |
|---|---|
| Estado | Aprobada (06-12-2026) |
| Prioridad | P1 |
| Requisitos PRD | RNF-02, RNF-03 |
| Depende de | F-018 (configuración), F-027 (movimiento «Brisa») |

## Contexto
F-027 dio a la tienda el movimiento «Brisa»: hojas de olivo que caen con un viento en calma y la rama del hero que se mece con él. Hoy es la única animación y se lee como **otoño**. La clienta quiere que la tienda acompañe la estación: elegir en el panel entre **Otoño, Invierno, Primavera y Verano**, dejar que la estación cambie sola según el calendario, o quitar la animación.

Las cuatro animaciones comparten lo que ya funciona en Brisa: el mismo viento, el mismo número máximo de elementos, la misma carga diferida y las mismas reglas de accesibilidad. Cambia **qué** cae o flota, sus colores y lo que se queda posado sobre el pie de página.

## Historias de usuario
- **HU-1** Como administradora, quiero elegir la estación de la tienda en el panel, o dejar que cambie sola, para darle un aspecto acorde a la época del año sin depender de un desarrollador.
- **HU-2** Como administradora, quiero poder quitar la animación, por ejemplo durante una campaña.
- **HU-3** Como visitante, quiero ver una animación serena que encaje con la estación, para sentir la tienda viva y cuidada.
- **HU-4** Como visitante sensible al movimiento o con un móvil modesto, quiero que cualquier estación respete lo mismo que Brisa: nada se mueve con movimiento reducido y la página carga igual de rápido.

## Criterios de aceptación
- **CA-1** En el panel (Configuración, pestaña «Apariencia») hay un campo «Animación de temporada» con seis opciones, en español: Automática, Otoño, Invierno, Primavera, Verano y Sin animación. Por defecto, **Otoño** (la animación actual de F-027, sin cambios visibles).
- **CA-2** Al guardar, todas las páginas públicas en los tres idiomas muestran la opción elegida en menos de un minuto, sin volver a desplegar. El cambio queda en el registro de auditoría (F-018).
- **CA-3** Cada estación tiene su animación propia, en los colores de la marca (la primavera añade los de las flores), con el mismo viento en calma y ráfagas ocasionales de Brisa:
  - **Otoño**: hojas de olivo que caen (F-027 tal cual).
  - **Invierno**: copos de nieve que caen despacio y oscilan.
  - **Primavera**: flores y pétalos de varios colores (rosa, coral, lavanda, amarillo y crema), con alguna hoja verde, que caen y giran. Es la estación más colorida.
  - **Verano**: motas de luz cálida que suben despacio con el viento.
- **CA-4** Con **Automática**, la tienda muestra la estación del calendario del hemisferio norte, en hora de Suiza: Primavera desde el 21 de marzo, Verano desde el 21 de junio, Otoño desde el 23 de septiembre e Invierno desde el 21 de diciembre. El cambio llega solo, sin que nadie guarde nada, como mucho 5 minutos después de la medianoche del día de cambio.
- **CA-5** Con **Sin animación** no cae ni flota nada, no hay nada posado sobre el pie y el código de la animación no se descarga. El resto de la página no cambia.
- **CA-6** En Otoño, Invierno y Primavera, sobre el borde superior del pie de página reposa un poco de lo que cae: unas hojas de olivo en otoño, una capa fina de nieve en invierno y unas flores y pétalos de colores en primavera. En Verano no hay nada posado. Es decoración quieta: nunca tapa texto ni enlaces, no recibe clics ni toques, los lectores de pantalla no la anuncian, no mueve nada de sitio y se ve también con movimiento reducido o ahorro de datos.
- **CA-7** Todas las estaciones cumplen CA-1, CA-5 y CA-6 de F-027: como mucho 9 elementos en movimiento en pantallas de menos de 700 px y 16 en las demás; detrás del contenido, sin clics ni anuncios a lectores de pantalla; nada se mueve con `prefers-reduced-motion: reduce` ni con ahorro de datos; el código se carga cuando el navegador está libre y solo el de la estación que se muestra.
- **CA-8** La rama del hero es la misma todo el año y se mece con el viento en todas las estaciones.
- **CA-9** Lighthouse sigue en Rendimiento ≥ 85 y resto ≥ 90 en todas las plantillas públicas, con cualquiera de las opciones.
- **CA-10** La guía de marca (`docs/brand/README.md`) describe las cuatro estaciones y lo que reposa sobre el pie.

## Estrategia de pruebas
- Unitarias: elección de estación (por defecto, valor desconocido → Otoño, Sin animación), estación del calendario en los días de cambio y alrededor de la medianoche suiza (también con horario de verano), segundos hasta el siguiente cambio, movimiento propio de cada estación (caída, subida en verano, reaparición por el lado correcto) y límites de elementos por ancho.
- E2E: cambiar la opción en el panel y ver en la portada (es, en, de) la estación nueva y lo que reposa sobre el pie (CA-1, CA-2, CA-6); Sin animación sin lienzo ni decoración (CA-5); capa decorativa oculta y sin clics en las cuatro (CA-7); movimiento reducido sin nada en marcha pero con la decoración del pie (CA-6, CA-7); axe sin violaciones.

## Casos límite y errores
- Valor guardado desconocido o ajuste vacío: se muestra Otoño.
- Automática justo en la medianoche del día de cambio: como mucho 5 minutos de retraso (CA-4).
- Si el código de la estación no llega a cargar, la página funciona igual, sin animación; la decoración del pie se ve igual, porque llega con el HTML.
- Pie de página en pantallas estrechas: la decoración se adapta al ancho y no crea desplazamiento horizontal.
- Dos administradoras cambian la estación a la vez: gana el último guardado (como el resto de Configuración).

## Fuera de alcance
- Programar un cambio de estación para una fecha concreta distinta del calendario.
- Calendario del hemisferio sur.
- Temas de fechas especiales (Navidad, San Valentín…).
- Una rama del hero distinta por estación.
- Cambiar los colores del resto de la tienda según la estación.

## Dudas
- Ninguna. Resueltas el 06-12-2026: motivos de CA-3 aprobados, Automática y Sin animación incluidas, decoración sobre el pie en Otoño, Invierno y Primavera, la rama no cambia. El 14-12-2026 se pidió una primavera más colorida (CA-3, CA-6).
