# F-041 — Emails del ciclo del pedido

| Campo | Valor |
|---|---|
| Estado | Hecha (16-12-2026). Aprobada el 23-11-2026. Ampliada el 16-12-2026 a petición del responsable: CA-3 y CA-7 |
| Prioridad | P0 |
| Requisitos PRD | RF-PED-03, RF-PED-08 |
| Depende de | F-040, F-006 |

## Contexto
El cliente recibe un email cuando su pedido se envía (con el seguimiento) y cuando se entrega (pidiéndole su opinión).

## Historias de usuario
- **HU-1** Como cliente, quiero saber cuándo sale mi pedido y poder seguirlo.
- **HU-2** Como tienda, quiero pedir la opinión del cliente cuando ya tiene su pedido.

## Criterios de aceptación
- **CA-1** Al registrar un envío se envía el email "Tu pedido está en camino", con las líneas del envío, el transportista y el enlace de seguimiento.
- **CA-2** Al marcar el pedido como `Entregado` se envía el email de agradecimiento con la petición de opinión: el cliente simplemente responde al email.
- **CA-3** Todos los emails del pedido van en el idioma del pedido y llevan un enlace **«Mis pedidos»**: lleva a la cuenta (si la hay) o, sin cuenta, a una página «Mis pedidos» con un enlace seguro, donde el cliente ve el estado de sus pedidos y el seguimiento de cada envío.
- **CA-4** El administrador recibe un email con cada pedido nuevo (resumen, packaging y enlace al panel).
- **CA-5** Un mismo cambio de estado no envía dos veces el mismo email.
- **CA-6** El panel muestra en el detalle del pedido los emails enviados de ese pedido.
- **CA-7** El resumen del pedido de los emails al cliente (confirmación y «en camino») y la página «Mis pedidos» enseñan, junto a cada línea, la **primera foto del producto**.

## Estrategia de pruebas
- Unitarias: elección de la plantilla y el idioma según el evento.
- E2E: registrar un envío → email capturado con el seguimiento en el idioma correcto; marcar como entregado → email de opinión.

## Casos límite y errores
- Si se registra un envío sin URL de seguimiento, el email muestra solo el número.
- Si un producto no tiene foto (o el cliente de correo bloquea las imágenes), la línea se lee igual: nombre y cantidad, sin hueco roto.

## Fuera de alcance
- Reseñas en la web (F-106).

## Dudas
- Ninguna.

## Notas de implementación (16-12-2026)
- **CA-4** ya estaba cubierto por F-033 (aviso de pedido nuevo a la tienda); aquí gana el enlace al pedido en el panel.
- **CA-3:** las cuentas de cliente no existen todavía (F-007, F-034), así que «Mis pedidos» es una página con enlace secreto. Enseña el pedido del enlace y los demás pedidos hechos con el mismo email, sin datos personales ni importes (plan D-4, D-5, D-11).
- **CA-7:** la foto de cada línea se guarda al comprar. En los emails va como decoración (texto alternativo vacío): el nombre del producto es el texto de al lado, y así un programa de correo que bloquee las imágenes no enseña el nombre dos veces.
- **Fotos subidas antes de esta feature:** no tienen el tamaño JPEG de los emails hasta ejecutar `pnpm media:sizes` (antes `media:og`); mientras, sus líneas salen sin foto.
