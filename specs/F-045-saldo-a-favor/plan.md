# F-045 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (21-12-2026): el responsable pidió empezar con los pagos y seguir sin parar |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-034 (cuenta) ✅, F-032 (checkout) ✅, F-033 (pedidos) ✅; F-042 crea los abonos de CA-3; F-043 para CA-10 y CA-11 |

## Fases
- **Fase 1 (esta):** el libro de saldo y lo que no toca el pago. Movimientos inmutables, saldo por email (CA-0, CA-1, CA-2), la cuenta enseña saldo e historial (CA-8), el panel lo enseña y hace ajustes manuales con motivo obligatorio y auditados (CA-9), y el aviso al borrar una cuenta con saldo (caso límite). Las reglas puras del checkout y del reparto del reembolso quedan escritas y probadas para las fases 2 y 3.
- **Fase 2 (sesión de pagos):** el checkout aplica el saldo (CA-4), lo reserva mientras la sesión de Stripe está abierta, lo consume en la transacción del pedido (CA-5) y confirma sin Stripe el pedido que el saldo cubre entero (CA-7).
- **Fase 3 (con F-042 y F-043):** el abono al editar un pedido a la baja y su email (CA-3, CA-6), y el reembolso de un pedido pagado en parte con saldo (CA-10, CA-11).

## Resumen técnico
El saldo es un **libro de movimientos**, como el stock (F-013): una tabla a la que solo se añaden filas, protegida por un *trigger* que rechaza `UPDATE` y `DELETE`. El saldo de un email es la suma de sus movimientos; nada lo guarda aparte, así que no puede descuadrarse. Toda escritura pasa por `src/lib/credit.ts`, en una transacción que bloquea el email (`pg_advisory_xact_lock`) y comprueba que el saldo no queda negativo.

## Modelo de datos
Colección `credit_movements` (Payload, en el grupo «Clientes» del panel):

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

## Fase 2, en avance (para revisar al empezarla)
- La sesión de Stripe lleva un cupón de un solo uso por el importe del saldo; `orderDraft` aceptará ese descuento si coincide con `metadata.credit`.
- Reserva: tabla `credit_holds` (sesión, email, importe, caduca con la sesión). Disponible = saldo − reservas vivas. El webhook convierte la reserva en el movimiento `purchase` dentro de la transacción del pedido; un pago fallido o una sesión caducada la sueltan (CA-5).
- Pedido cubierto entero: se crea sin Stripe con la misma función que el webhook, desde un borrador hecho en el servidor (CA-7).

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
