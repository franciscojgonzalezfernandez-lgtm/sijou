# F-045 — Tareas

## Fase 1
- [x] Dominio (`src/domain/credit/credit.ts`, 100 % de ramas): saldo, ajuste manual, aplicación en el checkout, reparto del reembolso
- [x] Colección `credit-movements` con *trigger* que rechaza `UPDATE` y `DELETE` (CA-1, CA-2)
- [x] `src/lib/credit.ts`: movimiento con bloqueo por email y saldo nunca negativo (D-3)
- [x] Panel: saldo del email buscado y «Nuevo ajuste» con motivo obligatorio (CA-9)
- [x] Cuenta: «Saldo a favor» con saldo e historial (CA-8) y aviso al borrar la cuenta
- [x] Unitarias, integración y E2E con axe

## Fase 2 (pagos)
- [ ] Reserva del saldo al abrir la sesión (`credit_holds`), cupón de Stripe por el saldo y casilla para no usarlo (CA-4)
- [ ] Consumo en la transacción del pedido; un pago fallido o una sesión caducada sueltan la reserva (CA-5)
- [ ] Pedido cubierto entero sin Stripe (CA-7)

## Fase 3 (con F-042 y F-043)
- [ ] Abono al editar un pedido a la baja, con email (CA-3, CA-6)
- [ ] Reembolso de un pedido pagado en parte con saldo (CA-10, CA-11)
