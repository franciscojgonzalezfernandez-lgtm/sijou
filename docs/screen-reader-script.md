# Guion de prueba con lectores de pantalla (F-071 CA-3)

Recorrido completo de compra con **VoiceOver** (iPhone y Mac) y **NVDA** (Windows). Dura unos 30 minutos por combinación. axe ya revisa cada página en CI; aquí se comprueba lo que una máquina no puede: que lo que se oye se entiende y basta para comprar.

## Antes de empezar
- Usa la tienda real en modo de prueba de Stripe, sin sesión iniciada y con el carrito vacío.
- Haz el recorrido **sin mirar la pantalla** siempre que puedas, y sin ratón en el ordenador.
- Haz el recorrido entero en español y repite los pasos 1, 4 y 7 en alemán y en inglés: la voz debe cambiar de idioma.

| | Encender y apagar | Siguiente elemento | Activar | Lista de encabezados |
|---|---|---|---|---|
| VoiceOver, iPhone | Triple clic en el botón lateral¹ | Deslizar a la derecha | Doble toque | Rotor, «Encabezados», y deslizar abajo |
| VoiceOver, Mac (Safari) | `Cmd` + `F5` | `Ctrl` + `Option` + `→` | `Ctrl` + `Option` + `Espacio` | `Ctrl` + `Option` + `U` |
| NVDA (Firefox o Chrome) | `Ctrl` + `Alt` + `N`, y `Insert` + `Q` | `↓` | `Intro` | `Insert` + `F7` |

¹ Se activa antes en Ajustes › Accesibilidad › Función rápida.

## Recorrido

| Paso | Qué hacer | Qué se debe oír |
|---|---|---|
| 1 | Abrir la portada | El título de la página y el idioma correcto. El primer elemento permite saltar al contenido. Las hojas que caen no se anuncian |
| 2 | Recorrer los encabezados | Un solo encabezado de nivel 1, y el resto en orden |
| 3 | Abrir el menú e ir a una categoría | Que el menú está abierto o cerrado, y cuál es la página actual. Al cerrarlo, el foco vuelve al botón |
| 4 | Recorrer dos productos del listado | Nombre, precio y, si procede, precio anterior, descuento y «Agotado». El corazón dice de qué producto es |
| 5 | Buscar un producto | Cuántas sugerencias hay y cuál está elegida al usar las flechas |
| 6 | En la ficha, recorrer las fotos y elegir otro tamaño | Una descripción útil de cada foto; el grupo «Tamaño», la opción elegida y el precio nuevo |
| 7 | Añadir al carrito | La confirmación, sin tener que buscarla, y el número nuevo del carrito |
| 8 | Abrir el carrito, cambiar la cantidad y el país | Los totales nuevos. Cada campo dice a qué producto pertenece |
| 9 | Quitar un producto y volver a añadirlo | Que se ha quitado; el foco no se pierde |
| 10 | Ir a pagar y dejar un campo obligatorio vacío | Qué campo falla y por qué. El formulario de tarjeta es de Stripe: comprueba que se puede entrar y salir de él |
| 11 | Pagar con la tarjeta de prueba `4242 4242 4242 4242` | La página de confirmación y el número de pedido |
| 12 | Abrir el pedido desde el enlace del email | El estado del pedido y sus productos |
| 13 | Abrir una dirección que no existe | «Página no encontrada» y cómo seguir |

## Cómo apuntar los hallazgos
Una fila por problema en [`launch-audit.md`](./launch-audit.md): lector y dispositivo, paso, qué se oyó y qué se esperaba. Se arregla antes de abrir todo lo que impida o confunda la compra.
