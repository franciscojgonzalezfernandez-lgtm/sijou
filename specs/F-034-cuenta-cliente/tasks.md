# F-034 — Tareas

## Fase 1
- [x] Consulta común de pedidos por email (`ordersByEmail`) para «Mis pedidos» y la cuenta; el enlace secreto sigue sin precios
- [x] Componente del pedido compartido (`OrderDetails`)
- [x] Dominio: repetir pedido, anonimizar, confirmar borrado, documento de exportación (100 %)
- [x] «Mi cuenta»: historial con total y seguimiento, repetir pedido, ayuda con el envío, idioma de los emails, exportar, borrar
- [x] `GET /api/account/export` con sesión, sin caché
- [x] Borrado en una transacción: pedidos anonimizados con token nuevo, emails sin datos, usuario y sesiones borrados
- [x] El cliente de prueba del seed paga el pedido de ejemplo (historial en E2E)
- [x] Unitarias, integración y E2E con axe

## Fase 2
- [x] CA-2 direcciones en «Mi cuenta» (fase 2b: tabla, crear, editar, borrar, predeterminada, exportación y borrado)
- [ ] CA-2 rellenar la dirección en el checkout (D-13, sesión de pagos)
- [x] CA-3 lista de deseos (fase 2a: tabla, corazón en ficha y listados, sección en «Mi cuenta», exportación y borrado)

## Cuando existan
- [x] CA-6 reservas y avisos (F-060, F-063; opciones de una reserva vencida con F-061)
- [x] CA-12 pagos pendientes (hecho en F-042 fase 2, plan D-15)
- [x] CA-13 saldo a favor (hecho en F-045, «Mi cuenta» muestra el saldo y sus movimientos)
