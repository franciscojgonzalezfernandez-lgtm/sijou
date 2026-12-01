# F-027 — Dirección de arte: movimiento «Brisa»

| Campo | Valor |
|---|---|
| Estado | Hecha (30-11-2026). Verificada en producción (01-12-2026): hojas en marcha, rama que se mece, hero en los 3 idiomas |
| Prioridad | P0 |
| Requisitos PRD | RNF-02, RNF-03 |
| Depende de | F-004, F-020. Forma parte de la línea visual de F-026 (diseño visual de la tienda) |

## Contexto
La tienda ya tiene marca, sistema de diseño y estructura (F-004, F-020…F-022), pero se ve plana. El 30-11-2026 se enseñó a la clienta un prototipo con tres niveles de movimiento (Sereno, Brisa, Inmersivo) y se eligió **Brisa**: la naturaleza en movimiento, con calma. Hojas de olivo que caen, la rama del logotipo que se mece con el mismo viento y secciones que aparecen al bajar.

Esta feature cambia la regla de movimiento de la guía de marca («mínimo: fundidos cortos») por la de Brisa y da a la portada un primer bloque (hero) a la altura de la marca. Los textos de la portada serán editables con F-024; aquí van en los mensajes.

## Historias de usuario
- **HU-1** Como visitante, quiero sentir la tienda viva y serena, como un taller junto a un olivo, para confiar en que es una marca cuidada.
- **HU-2** Como visitante sensible al movimiento, quiero que nada se mueva si mi dispositivo pide menos movimiento.
- **HU-3** Como visitante con un móvil modesto, quiero que la página cargue y responda igual de rápido que sin animaciones.
- **HU-4** Como clienta, quiero una portada que presente la marca y lleve a los productos.

## Criterios de aceptación
- **CA-1** En las páginas públicas caen hojas de olivo, en los colores de la marca, detrás del contenido: como mucho 9 en pantallas de menos de 700 px de ancho y 16 en las demás. Nunca tapan texto ni reciben clics o toques, y los lectores de pantalla no las anuncian.
- **CA-2** Las hojas siguen un viento con calma y ráfagas ocasionales. En la portada, la rama del hero se mece con ese mismo viento.
- **CA-3** La portada abre con un hero en el idioma de la página: etiqueta, titular (h1), entradilla, botón a «Todos los productos» y la rama, que se dibuja al cargar. Detrás, sombras de hojas difuminadas se mueven despacio, como luz entre ramas.
- **CA-4** En los listados, las tarjetas de producto aparecen con un desplazamiento suave al entrar en pantalla. Sin soporte del navegador, o antes de que se ejecute nada, todo está visible y en su sitio.
- **CA-5** Con `prefers-reduced-motion: reduce` no cae ninguna hoja, la rama está quieta y nada aparece con desplazamiento. Si la preferencia cambia con la página abierta, se respeta al momento.
- **CA-6** El movimiento no empeora la carga: el código de las hojas se descarga después de que la página haya cargado y el navegador esté libre, no mueve nada de sitio (CLS) y se para mientras la pestaña está oculta. Lighthouse sigue ≥ 90 × 4 en todas las plantillas públicas.
- **CA-7** La guía de marca (`docs/brand/README.md`) describe el movimiento Brisa.

## Estrategia de pruebas
- Unitarias: viento (límites, ráfagas, calma), número de hojas por ancho, movimiento de una hoja (caída, reaparición arriba, paso de un borde al otro), y cuándo se anima (movimiento reducido, ahorro de datos).
- E2E: capa de hojas oculta a lectores y sin clics, se pone en marcha y respeta el máximo de hojas (CA-1, CA-6); hero de la portada en 3 idiomas con axe y su botón (CA-3); la rama cambia de postura con el tiempo (CA-2); con movimiento reducido no hay nada en marcha (CA-5); listados sin desplazamiento horizontal y visibles con movimiento reducido (CA-4).

## Casos límite y errores
- Ahorro de datos activado (`Save-Data`): no se anima, como con movimiento reducido.
- Ventana redimensionada o girada: el lienzo se adapta y el número de hojas se recalcula.
- Pantallas de alta densidad: la nitidez se limita a 2× para no gastar de más.
- Si el código de las hojas no llega a cargar, la página funciona igual.

## Fuera de alcance
- Los niveles Sereno e Inmersivo del prototipo (cursor que sopla, luz que sigue, lectura del viento).
- El «escáner» de ingredientes de las tarjetas: necesita datos de ingredientes que aún no existen.
- La edición de los textos de la portada desde el panel (F-024).

## Dudas
- Ninguna. La clienta eligió Brisa el 30-11-2026.
