# F-045 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (21-12-2026): el responsable pidió empezar con los pagos y seguir sin parar |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-034 (cuenta) ✅, F-032 (checkout) ✅, F-033 (pedidos) ✅; F-042 crea los abonos de CA-3; F-043 para CA-10 y CA-11 |

## Fases
- **Fase 1 (esta):** el libro de saldo y lo que no toca el pago. Movimientos inmutables, saldo por email (CA-0, CA-1, CA-2), la cuenta enseña saldo e historial (CA-8), el panel lo enseña y hace ajustes manuales con motivo obligatorio y auditados (CA-9), y el aviso al borrar una cuenta con saldo (caso límite). Las reglas puras del checkout y del reparto del reembolso quedan escritas y probadas para las fases 2 y 3.
- **Fase 2 (sesión de pagos):** el checkout aplica el saldo (CA-4), lo reserva mientras la sesión de Stripe está abierta, lo consume en la transacción del pedido (CA-5) y confirma sin cobro el pedido que el saldo cubre entero (CA-7, D-10).
- **Fase 3 (con F-042 y F-043):** el abono al editar un pedido a la baja y su email (CA-3, CA-6), y el reembolso de un pedido pagado en parte con saldo (CA-10, CA-11).

## Resumen técnico
El saldo es un **libro de movimientos**, como el stock (F-013): una tabla a la que solo se añaden filas, protegida por un *trigger* que rechaza `UPDATE` y `DELETE`. El saldo de un email es la suma de sus movimientos; nada lo guarda aparte, así que no puede descuadrarse. Toda escritura pasa por `src/lib/credit.ts`, en una transacción que bloquea el email (`pg_advisory_xact_lock`) y comprueba que el saldo no queda negativo.

## Modelo de datos
Colección `credit_movements` (Payload, en el grupo «Ventas» del panel, junto a los pedidos):

| Campo | Tipo | Notas |
|---|---|---|
| `email` | email, índice | En minúsculas. El saldo va con el email, no con la cuenta (CA-6) |
| `amount` | number | Rappen, con signo: + abono, − consumo (CA-2) |
| `reason` | select | `orderEdit` (edición de pedido), `manual` (ajuste manual), `purchase` (uso en compra), `purchaseReturn` (devolución de uso) |
| `order` | relación a `orders` | Opcional |
| `comment` | textarea | Obligatorio en `manual` (CA-9), hasta 500 caracteres |
| `author` | text | Email de la administradora, o «Sistema» |
| `createdAt` | date | La fecha del movimiento |

- Acceso: leer y crear, solo administradoras; nadie actualiza ni borra (también el *trigger* en la base de datos). El formulario del panel solo crea `manual`; los demás motivos los escribe el servidor.
- Auditoría: el movimiento guarda autor, fecha y comentario y no se puede cambiar; es su propio registro, como `stock_movements`.

## Decisiones
- **D-1. Libro inmutable (CA-1).** Igual que `stock_movements`: *trigger* `credit_movements_immutable`. Una corrección es un movimiento nuevo de signo contrario.
- **D-2. Saldo por email (CA-6).** La cuenta del cliente enseña el saldo de su email verificado. Un invitado no ve ni usa saldo hasta que crea la cuenta con ese email (el flujo de F-007 ya exige verificar el email antes de existir, así que el saldo «aparece al verificar» sin código extra).
- **D-3. Nunca negativo.** `addMovement` bloquea el email, suma y rechaza un movimiento que dejaría el saldo por debajo de 0. Un ajuste manual negativo mayor que el saldo se rechaza con mensaje en español.
- **D-4. Panel (CA-9).** La lista de `credit_movements` filtrada por email y el formulario «Nuevo ajuste»: email, importe en CHF (con signo), comentario obligatorio. Arriba de la lista, el saldo del email filtrado. No hay ficha de cliente en Payload (las cuentas son de Better Auth): el email hace de ficha.
- **D-5. Cuenta (CA-8).** Sección «Saldo a favor» en `/account`, solo si hay movimientos: saldo actual y la lista (fecha, motivo en el idioma del cliente, importe, número de pedido si lo hay).
- **D-6. Borrar la cuenta (caso límite).** Si hay saldo, la confirmación de borrado (F-034) dice cuánto se pierde. Los movimientos se conservan (son contabilidad del pedido), pero sin cuenta nadie puede usarlos: el saldo «desaparece» para el cliente. Si vuelve a crear la cuenta con el mismo email, lo recupera; se acepta (es su dinero).
- **D-7. Reglas puras para las fases 2 y 3** (`src/domain/credit/credit.ts`, 100 % de ramas): `balanceOf(movements)`, `applyCredit(total, available, wanted)` (cuánto se aplica y cuánto cobra Stripe, CA-4, CA-7) y `splitRefund(amount, paidWithCredit, alreadyBack)` (qué parte vuelve como saldo y cuál por Stripe, CA-10).

## Fase 2: decisiones (21-12-2026)
- **D-8. Reserva.** Tabla `credit_holds` (sesión, email, importe, caducidad), fuera de Payload: solo la escribe el servidor. Al abrir la sesión de Stripe, en una transacción con el email bloqueado, se comprueba que el saldo menos las reservas vivas de *otras* sesiones cubre el importe y se reserva; si no, la sesión se hace caducar y el cliente vuelve al carrito. Caduca una hora después que la sesión; `checkout.session.completed` sin pagar (método aplazado) la alarga a dos semanas y `async_payment_failed` la suelta. Si el navegador abre otra sesión (cambió el carrito o desmarcó la casilla), la anterior se hace caducar en Stripe y su reserva se suelta; si Stripe no puede (ya se pagó), la reserva se queda. Disponible = saldo − reservas vivas, también para los ajustes manuales negativos.
- **D-9. Cupón y envío.** La sesión lleva un cupón de un solo uso por el saldo aplicado (`amount_off`, `max_redemptions: 1`, caduca con la reserva), con el nombre «Saldo a favor» en el idioma del cliente, y `customer_email` fijado al de la cuenta (el saldo va con el email, CA-6). Los cupones de Stripe no descuentan la tarifa de envío, así que con saldo el envío va como una línea `kind: shipping`. `orderDraft` solo acepta descuentos que sumen exactamente `metadata.credit`; cualquier otro descuento sigue siendo rechazado.
- **D-10. Pedido cubierto entero (CA-7).** No hay formulario de dirección propio: la sesión de Stripe cobra 0 CHF (`payment_status: no_payment_required`), solo recoge la dirección, y el mismo webhook crea el pedido sin `payment_intent`. Ningún dinero pasa por Stripe; se evita duplicar el formulario de dirección y la verificación de país.
- **D-11. Mínimo de Stripe.** Stripe no cobra menos de 0,50 CHF. Si el saldo no cubre todo, se aplica como mucho `total − 0,50`.
- **D-12. Importes del pedido.** `total` es lo que vale el pedido (líneas + packaging + envío) y `credit` lo pagado con saldo; Stripe cobró `total − credit`. Al consumir, si el saldo bajó mientras el pago estaba abierto (no debería, por D-8), se consume lo que haya, nunca por debajo de 0, y salta una alerta.
- **D-13. Falta de stock.** Lo que no se puede enviar vuelve primero a la tarjeta, hasta lo que cobró Stripe, y el resto como saldo (`purchaseReturn`) en la misma transacción del pedido (`splitRefund`, CA-10).

## Fase 3: reembolsos (decisiones, 21-12-2026, aprobado por delegación)
- **D-14. Reparto de cada reembolso (CA-10).** Todo reembolso de un pedido con `credit > 0` se reparte con `splitRefund`: primero a la tarjeta, hasta lo que cobró Stripe (`total − credit`) menos lo que ya volvió a la tarjeta; el resto, como saldo (`purchaseReturn`), hasta lo pagado con saldo menos lo que ya volvió como saldo. Lo que ya volvió como saldo se lee del libro (movimientos `purchaseReturn` del pedido); lo que volvió a la tarjeta es `refunded` menos eso. Así el panel nunca pide a Stripe más de lo que cobró, y el máximo del formulario sigue siendo `total − refunded`.
- **D-15. Ejecución.** En la misma transacción del reembolso: la parte en saldo se apunta al email del movimiento `purchase` del pedido, con el autor del panel; la parte en dinero va a Stripe (si es 0, no se llama a Stripe; un pedido cubierto entero con saldo no tiene pago de Stripe y aun así se reembolsa). La fila del reembolso guarda el total y, en una columna nueva `credit`, la parte devuelta como saldo; sin llamada a Stripe, su identificador es `credit-{requestId}`. El email de reembolso dice qué parte vuelve como saldo.
- **D-16. Reintento de la falta de stock.** El botón del panel que repite un reembolso por falta de stock pendiente pide a Stripe solo la parte en dinero (la de saldo se devolvió en la transacción del pedido), como el reintento del webhook.
- **D-17. Desistimiento (CA-11, decisión del responsable, 21-12-2026).** Solo se devuelve en dinero lo que se pagó en dinero; lo pagado con saldo vuelve como saldo. Es el mismo reparto de D-14: el reembolso de un desistimiento («Rellenar con el desistimiento» en el panel) pasa por `refundParts` como cualquier otro, así que no hace falta código nuevo ni una vía de transferencia. Las condiciones de cambios y desistimiento (F-053, textos de la asesoría) deben decirlo.

## Constitución
- Dinero solo en transacciones y con su movimiento; libro inmutable; nada se calcula fuera del servidor. Panel en español; cuenta en los tres idiomas. El email es dato personal: el libro solo lo ve una administradora y el propio cliente.

## Pruebas
- Unitarias (100 % de ramas): saldo, validación del ajuste, aplicación en el checkout (parcial y total), reparto del reembolso.
- Integración: un ajuste que dejaría negativo se rechaza; dos ajustes simultáneos no dejan el saldo negativo; el *trigger* rechaza `UPDATE` y `DELETE`.
- E2E: la administradora abona 10 CHF al cliente de prueba con comentario; el cliente lo ve en su cuenta (axe); un ajuste sin comentario se rechaza.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Doble gasto entre dos checkouts (fase 2) | Bloqueo por email y reservas con caducidad |
| Saldo de un invitado que nunca crea la cuenta | Se queda en el libro, sin caducar (CA-0); visible en el panel |
