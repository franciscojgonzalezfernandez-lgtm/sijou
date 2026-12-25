# F-062 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por el responsable (25-12-2026) |
| Spec | [spec.md](./spec.md) |
| Depende de | F-060 (reservas), F-063 (avisos), F-061 (elecciones y nueva fecha) |

## Resumen técnico
Una vista propia en el panel, «Reservas», que se calcula al leer a partir de los pedidos. No guarda datos nuevos.

## Decisiones
- **D-1. Orden de entrega.** F-062 se construye antes que F-061. Sin F-061 ya sirve para decidir qué reponer, y F-061 añade después la elección del cliente y el botón de nueva fecha en el detalle.
- **D-2. Consulta (CA-1).** Una consulta agrupa las líneas `reserved` por variante: unidades, número de reservas, la más antigua y la fecha máxima más próxima. Otra cuenta los avisos abiertos de F-063. Aparecen las variantes con reservas o con avisos: una variante que solo tiene avisos también dice qué reponer.
- **D-3. Orden (CA-2).** Por reservas (de más a menos, por defecto), unidades o antigüedad, en la dirección de la página, para poder guardarla. El orden se decide en una función pura con desempate fijo.
- **D-4. Detalle (CA-3).** La cola en el orden en que se sirve, el mismo de `assignReservations`: cliente, enlace al pedido, unidades, fecha, fecha máxima y elección.
- **D-5. Vencidas y en riesgo (CA-4).** Con el texto «Vencida» o «En riesgo» y un icono, además del color. Usa `reservationDue`, que se crea aquí con 7 días fijos; F-061 lo pasa a Ajustes.
- **D-6. Dar de alta un lote (CA-5).** Enlace al panel de stock de la variante, con su formulario abierto. Es el mismo endpoint de siempre, que ya sirve la cola.
- **D-7. Acceso y móvil (CA-6).** Solo administradoras, comprobado en el servidor. En pantallas estrechas la tabla pasa a tarjetas, como la de stock.

## Modelo de datos
Sin cambios ni migración.

## Rutas, acciones y contratos
- `/admin/reservas` y `/admin/reservas/[variant]`, vistas del panel renderizadas en el servidor, con entrada en el grupo «Pedidos» del menú.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- I y III: no afecta a las páginas públicas; el panel está en español. II: axe en las dos vistas y uso con teclado.
- IV: solo lectura; el stock cambia por el endpoint que ya existe. VI: los datos de clientes solo salen con sesión de administradora.
- V: unitarias, integración y E2E. VII: sin tablas ni estados nuevos.

## Pruebas
- Unitarias: orden y desempates, `reservationDue`.
- Integración: agrupación con varias variantes, líneas servidas y reembolsadas que no cuentan, avisos, orden de la cola igual al de la asignación, acceso sin sesión.
- E2E: el de la spec, también en móvil.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| El orden mostrado no coincide con el que se sirve | Una prueba compara la vista con `assignReservations` |
