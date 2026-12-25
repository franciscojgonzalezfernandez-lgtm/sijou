# F-061 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por el responsable (25-12-2026), con las propuestas 1 y 2 |
| Spec | [spec.md](./spec.md) |
| Depende de | F-060 (reservas), F-043 y F-045 (reembolsos y saldo), F-014 (tarea diaria) |

## Decisiones del responsable (aprobadas el 25-12-2026)
1. **Envío y packaging al cancelar.** La spec pide el reembolso total «de esa línea». Propuesta: si el cliente cancela lo último que quedaba en el pedido de reserva, se devuelven también el envío y el packaging que pagó en él, porque no se le va a enviar nada.
2. **Aviso de la nueva fecha.** La spec no dice si el cliente que decide esperar recibe un email cuando la tienda fija la nueva fecha. Propuesta: sí, uno solo, porque es la respuesta a su elección. No es un recordatorio (CA-6).

## Resumen técnico
La tarea diaria busca líneas reservadas en riesgo o vencidas. A la administradora le manda un resumen, y a cada cliente un email por línea y fecha. El cliente elige en una página propia o en su cuenta. Cancelar usa el mismo reembolso que el panel.

## Decisiones
- **D-1. Qué está en riesgo o vencido.** `reservationDue(reservedUntil, hoy, días)` devuelve `onTime`, `atRisk` o `overdue`, con días de Zúrich. En riesgo: faltan los días configurados o menos. Vencida: desde el día siguiente a la fecha (CA-2). Los días se guardan en Ajustes, 7 por defecto.
- **D-2. Tarea diaria (CA-1, CA-2, CA-8).** Se añade a `runStockDaily`, después de servir ofertas y caducidades. El aviso a la administradora va como sección nueva del resumen diario que ya recibe, sin otro email. Si la tarea no corrió un día, al siguiente trata todo lo vencido.
- **D-3. Una sola vez (CA-6, CA-8).** Cada email lleva la clave única `reservation-overdue:{línea}:{fecha}`, que la bandeja de salida ya impide repetir. Con una fecha nueva la clave cambia y el proceso empieza otra vez (CA-5).
- **D-4. Enlaces (CA-3).** Una tabla nueva, `reservation_choices`, con una fila por línea y fecha: `token` aleatorio de 32 bytes, `choice` (vacío, `wait` o `cancel`) y `chosen_at`. Es el mismo tipo de enlace que «Mis pedidos» y el pago de diferencias: un secreto aleatorio guardado en el servidor hace de firma. Los dos enlaces del email llevan a la misma página con una opción marcada. Abrirla no cambia nada, porque los filtros de correo abren enlaces: solo cuenta el botón de confirmar. Usado, el enlace muestra lo que se eligió.
- **D-5. Cancelar (CA-4).** La acción toma el bloqueo de la cola y del pedido, comprueba que la línea sigue reservada y llama a `refundOrder` con esa línea. Así valen sus reglas: lo pagado con dinero vuelve en dinero y lo pagado con saldo, en saldo; la línea sale de la cola sin devolver stock, y el email de reembolso ya existe. La clave de idempotencia es la fila de `reservation_choices`, así que dos clics o un reintento no devuelven dos veces.
- **D-6. Stock que entra a la vez (caso límite).** El lote y la cancelación toman el mismo bloqueo. Quien llega segundo ve el estado nuevo: el cliente lee que su reserva ya está en preparación, o el lote sirve a la siguiente de la cola.
- **D-7. Esperar (CA-5).** Se guarda la elección y la línea conserva su sitio, que depende de la fecha del pedido. La administradora fija la nueva fecha en el panel de reservas (F-062), por variante, para las líneas vencidas. Solo cambia `reserved_until` de esas líneas; la fecha del producto es otra cosa (F-060 CA-13). Quien eligió esperar puede cancelar desde su cuenta mientras no haya una fecha nueva.
- **D-8. Cuenta.** «Mis pedidos» muestra las dos opciones en cada línea vencida, solo con sesión iniciada. El enlace secreto de «Mis pedidos» no permite cancelar.

## Modelo de datos
Una migración: la tabla `reservation_choices` (línea, pedido, fecha, `token` único, elección, cuándo; única por línea y fecha) y el campo `reservationWarningDays` en Ajustes.

## Rutas, acciones y contratos
- `/[locale]/reservation/[token]`, traducida, sin indexar y sin caché.
- `chooseReservation(token, choice)` y `chooseFromAccount(orderId, lineId, choice)`, Server Actions que funcionan sin JavaScript.
- Plantillas de email `reservation-overdue` y, con la decisión 2, `reservation-new-date`, en es, en y de.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- I: página sin JavaScript propio. II y III: axe y textos en los tres idiomas.
- IV: elección, línea y reembolso con bloqueo de la fila; importes del servidor.
- V: unitarias, integración y E2E de la spec. VI: secreto aleatorio, página sin datos personales y límite de intentos por IP.
- VII: reutiliza el reembolso, la bandeja de salida y la tarea diaria.

## Pruebas
- Unitarias: `reservationDue` en los límites y cambios de hora, estados del enlace.
- Integración: dos ejecuciones de la tarea, un email; lote y cancelación a la vez; cancelar dos veces, un reembolso; nueva fecha, proceso nuevo; pedido pagado con saldo.
- E2E: los de la spec.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Stripe rechaza el reembolso | No se guarda la elección, la línea sigue reservada y el cliente ve que lo intente más tarde; alerta a la tienda |
| Un filtro de correo abre el enlace | Abrir no elige nada (D-4) |
