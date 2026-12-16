# F-034 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (16-12-2026): el cliente pidió avanzar sin esperar su revisión |
| Spec | [spec.md](./spec.md) |
| Depende de | F-007 (fase 1, en producción), F-041 («Mis pedidos») |

## Alcance por fases
- **Fase 1 (esta PR):** CA-1 historial con seguimiento y total, CA-4 repetir pedido, CA-5 idioma preferido, CA-7 exportar, CA-8 borrar cuenta, CA-9 pedidos de invitado, CA-10, CA-11.
- **Fase 2:** CA-2 direcciones (y rellenarlas en el checkout) y CA-3 lista de deseos.
- **Cuando existan sus features:** CA-6 (F-060, F-063), CA-12 (F-042), CA-13 (F-045). La sesión de pagos lleva F-042 a F-045; esta feature no toca el checkout ni Stripe.

## Decisiones
- **D-1. Los pedidos de la cuenta son los de su email verificado.** Los pedidos no guardan a qué cuenta pertenecen: se buscan por email (sin distinguir mayúsculas), como «Mis pedidos» (F-041 D-5). F-007 solo deja entrar con el email verificado, así que **CA-9 se cumple sin migrar nada**: los pedidos de invitado con ese email aparecen en cuanto se verifica. No hace falta columna nueva en `orders`.
- **D-2. Sin ids de pedido en la URL.** El historial se pinta entero en «Mi cuenta» (el último pedido abierto, los demás plegados con `<details>`, como F-041). El caso límite «cambiar el id da 404» no puede darse: no hay URL por pedido. Las acciones que reciben un número de pedido (repetir) comprueban en el servidor que pertenece al email de la sesión; si no, responden como si no existiera.
- **D-3. Una sola consulta de pedidos para «Mis pedidos» y la cuenta.** `src/lib/my-orders.ts` pasa a tener `ordersByEmail(payload, email, options)`; la cuenta pide además el total y el id de variante de cada línea. El componente del pedido se saca de la página de F-041 a `src/components/orders/order-details.tsx` y lo usan las dos páginas.
- **D-4. Repetir pedido (CA-4).** Server Action `repeatOrder(number)`: lee las líneas del pedido (solo productos, nunca el packaging), su disponibilidad y precio de hoy con `readCartCatalog`, y la función de dominio `repeatLines` decide qué entra en el carrito (la cantidad que queda, hasta el stock) y qué no (agotado, retirado o carrito lleno). Lleva al carrito con un aviso que nombra lo que no se pudo añadir. Funciona sin JavaScript.
- **D-5. Idioma preferido (CA-5).** Columna `locale` de `auth_user` (ya existe, F-007). Se fija al registrarse con el idioma activo y se cambia en «Mi cuenta». La usan los emails de la cuenta (F-007). Los emails de un pedido siguen usando el idioma del pedido (F-041), que es el que el cliente tenía al comprar.
- **D-6. Exportar (CA-7).** Ruta `GET /api/account/export` (Route Handler fuera de Payload, como `/api/search/suggest`; mismo origen, requiere sesión, `Cache-Control: no-store`, `Content-Disposition: attachment`): JSON con el perfil (nombre, email, idioma, fecha de alta) y los pedidos del email con líneas, envíos, dirección de envío y totales. Nada de hashes, tokens ni sesiones.
- **D-7. Borrar la cuenta (CA-8).** Server Action con confirmación explícita (escribir el email de la cuenta; el botón solo envía el formulario). En una transacción:
  1. Pedidos del email: se anonimizan con la función de dominio `anonymizeOrder`: email `borrado-<id>@invalid`, nombre «—», dirección, teléfono, empresa y NIF vacíos o «—»; se conservan número, fechas, líneas, importes, país, código postal (IVA y contabilidad) y estado. Se cambia `access_token` para que los enlaces de «Mis pedidos» dejen de funcionar.
  2. Emails de la cola a ese email: se borran sus datos (`data` y `to` anonimizados).
  3. `auth_user` se borra (sesiones y cuentas caen por `ON DELETE CASCADE`).
  4. Se borran las cookies de sesión y del carrito, y se vuelve a la portada con un mensaje.
- **D-8. Sesión obligatoria (CA-10).** Sin sesión, «Mi cuenta» muestra el formulario de entrar (F-007); la exportación responde 401. Todo `noindex`, ya bloqueado en `robots.txt`.
- **D-9. «¿Problema con tu envío?» (CA-11).** En cada pedido, un enlace `mailto:` al email de contacto de Ajustes con el número de pedido en el asunto, y un enlace al formulario de contacto. Rellenar el formulario desde la URL obligaría a renderizar la página de contacto en cada visita (peor rendimiento): se deja fuera.

## Datos
Sin migraciones: `auth_user.locale` y `orders` ya tienen lo necesario.

## Lógica de dominio (`src/domain/account/`)
- `repeatLines(cart, lines, catalog)` → `{ cart, added, missing }`.
- `anonymizeOrder(order, id)` → los campos que cambian.
- `exportDocument(profile, orders)` → el JSON exportado (forma fija y versionada).
Cobertura 100 %.

## Interfaz
«Mi cuenta» con secciones: saludo y cerrar sesión (F-007), **Mis pedidos**, **Idioma de los emails**, **Mis datos** (exportar, borrar). Formularios con los componentes del contacto; textos en `Account` (es, en, de).

## Comprobación de la constitución
- I: la cuenta se renderiza en cada visita sin JS extra salvo las islas de los formularios; fuera del índice.
- II: WCAG AA, axe en el E2E, confirmación de borrado accesible (etiqueta y error enlazados).
- III: textos en los tres idiomas.
- IV: repetir pedido usa el stock y el precio de hoy, nunca reserva.
- VI: los datos de un cliente solo con su sesión; borrado real de datos personales; exportación sin secretos.
- IX: todo en el servidor; las acciones funcionan sin JavaScript.

## Pruebas
- Unitarias: `repeatLines` (disponible, menos stock, agotado, retirado, carrito lleno, packaging), `anonymizeOrder`, `exportDocument`.
- Integración: historial por email (incluidos pedidos de invitado, CA-9), otro email no ve nada, repetir un pedido ajeno no hace nada, exportar, borrar (pedidos anonimizados, token cambiado, usuario y sesiones borrados), cambio de idioma.
- E2E: entrar con el cliente de prueba → ver el pedido de ejemplo con su seguimiento → repetir pedido → cambiar idioma → exportar; borrar una cuenta creada para la prueba (con un pedido sembrado para ella). axe en cada estado.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Borrar datos que la ley obliga a conservar | Solo se borran datos personales; número, líneas, importes, país y CP quedan (D-7) |
| Ver pedidos de otro | Siempre por el email de la sesión del servidor; prueba de integración |
| Que el seed de pruebas acabe en producción | El cliente y su pedido solo se crean donde corre el seed (CI y previews) |
