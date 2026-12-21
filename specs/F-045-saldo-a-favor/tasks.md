# F-045 — Tareas

## Fase 1
- [x] Dominio (`src/domain/credit/credit.ts`, 100 % de ramas): saldo, ajuste manual, aplicación en el checkout, reparto del reembolso
- [x] Colección `credit-movements` con *trigger* que rechaza `UPDATE` y `DELETE` (CA-1, CA-2)
- [x] `src/lib/credit.ts`: movimiento con bloqueo por email y saldo nunca negativo (D-3)
- [x] Panel: saldo del email buscado y «Nuevo ajuste» con motivo obligatorio (CA-9)
- [x] Cuenta: «Saldo a favor» con saldo e historial (CA-8) y aviso al borrar la cuenta
- [x] Unitarias, integración y E2E con axe

## Fase 2 (pagos)
- [x] Reserva del saldo al abrir la sesión (`credit_holds`), cupón de Stripe por el saldo y casilla para no usarlo (CA-4, D-8)
- [x] Consumo en la transacción del pedido; un pago fallido, una sesión abandonada o caducada sueltan la reserva (CA-5)
- [x] Pedido cubierto entero sin cobro (CA-7, D-10)
- [x] Falta de stock en un pedido con saldo: tarjeta primero, el resto como saldo (CA-10 para este caso)
- [x] El pedido, la confirmación y los emails enseñan lo pagado con saldo
- [x] Unitarias, integración (checkout y webhook) y E2E de la casilla con axe
- [ ] Paso manual: permiso de escritura en Cupones para la clave restringida de Stripe (`docs/payments.md`)
- [x] Tras fusionar F-043: el reembolso desde el panel no puede devolver por Stripe más de lo que cobró Stripe; lo pagado con saldo vuelve como saldo (fase 3, D-14…D-16)

## Fase 3 (con F-042 y F-043)
- [x] Abono al editar un pedido a la baja, con email (CA-3, CA-6): hecho en F-042 (fase 1, D-5); la subida toma el saldo primero (fase 2, D-10)
- [x] Reembolso de un pedido pagado en parte con saldo (CA-10): reparto tarjeta primero, saldo después; pedido cubierto entero sin pago de Stripe; reintento de la falta de stock solo por la parte en dinero; email y panel con la parte en saldo
- [x] CA-11: desistimiento — lo pagado en dinero vuelve por Stripe y lo pagado con saldo, como saldo (D-17, decisión del responsable); ya lo hace el reparto de D-14
