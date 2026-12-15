# F-041 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Propuesto (16-12-2026). Pendiente de aprobar D-1…D-9 |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Depende de | F-040 ✅ (envíos y estados), F-006 🔨 (cola de emails, ya en producción), F-033 ✅ (emails de pedido nuevo) |

## Resumen técnico

La tienda ya manda dos emails por pedido (F-033): la confirmación al cliente y el aviso de pedido nuevo a la tienda. Desde F-040 la administradora registra envíos y entregas, pero el cliente no se entera. Esta feature cierra el ciclo:

- **«Tu pedido está en camino»** al registrar cada envío, con las líneas de ese paquete, el transportista y el seguimiento (CA-1).
- **«¿Qué te ha parecido?»** cuando el pedido pasa a `Entregado`: da las gracias y pide la opinión; el cliente responde al propio email (CA-2, TA-12).
- **Página de estado del pedido**, pública y sin cuenta, a la que se llega por un enlace secreto que va en todos los emails del pedido (CA-3). Las cuentas de cliente (F-007, F-034) no existen todavía.
- **Emails del pedido en el panel**: el detalle del pedido enseña qué emails salieron, a quién y en qué estado (CA-6).

Todo se apoya en lo que ya hay: los emails se encolan con `enqueueEmail` **dentro de la misma transacción** que registra el envío o la entrega (si la transacción falla, no hay email; si se confirma, sale), y la clave única de la cola impide el duplicado (CA-5). No hay dependencias nuevas.

CA-4 (aviso de pedido nuevo a la tienda) **ya funciona desde F-033**. Aquí solo se le añade el enlace directo al pedido en el panel (D-1).

## Modelo de datos

Una migración, `add_order_lifecycle_emails`:

| Tabla | Cambio | Notas |
|---|---|---|
| `orders` | columna `access_token` (text, única, no nula) | Secreto de la página de estado (D-4). 32 bytes aleatorios en base64url. Se genera al crear el pedido; la migración lo rellena en los pedidos que ya existen. Oculto en el panel y fuera de la API. |
| `emails` | columna `order_id` (entero, nula, con índice, FK a `orders` con `ON DELETE SET NULL`) | Une cada email con su pedido (D-6). La migración la rellena en los emails ya encolados a partir de su clave (`order-confirmation:{id}`, `order-new-admin:{id}:…`). |
| `emails.template` (enum) | dos valores nuevos: `order-shipped`, `order-delivered` | Como en F-006: plantilla nueva = migración. |

`down` quita las dos columnas; los valores del enum se quedan (Postgres no los borra, igual que en migraciones anteriores).

### Claves de la cola (CA-5)

| Email | Clave | Efecto |
|---|---|---|
| Enviado | `order-shipped:{pedido}:{envío}` | Un email por paquete, nunca dos del mismo. |
| Entregado | `order-delivered:{pedido}` | Uno por pedido, llegue como llegue a `Entregado`. |

### Lo que se guarda en cada email

Como en F-033, el email lleva una **foto fija** de lo que cuenta en el momento de encolarlo (no se vuelve a leer el pedido al enviar):

- **Enviado:** número de pedido, líneas del paquete (nombre, variante, cantidad), transportista, número y URL de seguimiento (pueden faltar), si quedan líneas por enviar, y el enlace a la página de estado.
- **Entregado:** número de pedido, nombre del destinatario y el enlace a la página de estado.

Sin precios ni dirección: no hacen falta y así el email reenviado a un tercero enseña menos.

## Rutas, acciones y contratos

### Escritura (en `src/lib/order-management.ts`)

- `addShipment` → tras guardar el envío y el nuevo estado, **encola `order-shipped`** en la misma transacción.
- `markShipmentDelivered` y `changeStatus` → si el pedido **pasa a `delivered`** en esa llamada, **encolan `order-delivered`**. Las dos vías usan la misma función y la misma clave.
- Pedidos `cancelled` o `refunded` no encolan nada (hoy la máquina de estados ya impide enviarlos; se comprueba igualmente).

### Reglas puras (en `src/domain/orders/lifecycle-emails.ts`, nuevo)

- `shippedEmail(order, shipment)` y `deliveredEmail(order)` → devuelven clave, plantilla, idioma (el del pedido), destinatario y datos. Es lo que piden las pruebas unitarias de la spec («elección de la plantilla y el idioma según el evento»).
- `orderStatusPath(locale, token)` → la ruta localizada de la página de estado.

### Página de estado (pública)

| Idioma | Ruta |
|---|---|
| es | `/es/pedido/{token}` |
| en | `/en/order/{token}` |
| de | `/de/bestellung/{token}` |

- Componente de servidor, sin JavaScript propio (constitución IX). Lee el pedido por `access_token`; si no existe → 404 real.
- Enseña: número, fecha, **estado** en palabras del cliente, las líneas con su estado, y cada envío con transportista, número, enlace de seguimiento y fecha de entrega. Enlace de contacto de la tienda.
- **No enseña** dirección, email, teléfono, precios ni método de pago (D-5).
- `noindex`, fuera del sitemap, `Referrer-Policy: no-referrer` y `Cache-Control: private, no-store`. Se renderiza en cada visita (`instant = false`, como el carrito).
- El selector de idioma lleva a la misma página en el otro idioma con el mismo token.

### Panel

- `GET /api/orders/:id/emails` (solo administradores, `no-store`) → lista de emails del pedido: plantilla, destinatario, estado, fecha de creación y de envío, id para enlazar.

### Emails ya existentes

- `order-confirmation` gana el enlace a la página de estado (CA-3 dice «todos los emails»).
- `order-new-admin` gana el enlace al pedido en el panel (CA-4).
- `enqueueEmail` acepta `orderId` y lo guarda; F-033 lo pasa también.

## Componentes de interfaz

- **Plantillas** en `src/emails/templates.tsx`: `orderShipped` y `orderDelivered`, con el mismo `EmailLayout` y textos en `messages/{es,en,de}.json` (namespace `Emails`). Si no hay URL de seguimiento, se enseña solo el número; si no hay ni número, solo el transportista (caso límite de la spec).
- **Página de estado**: `src/app/(frontend)/[locale]/order/[token]/page.tsx`, con los componentes `ui/` existentes. Namespace `OrderStatus` en los tres idiomas.
- **Panel**: `OrderPanel.tsx` gana la sección «Emails enviados» (tabla accesible: plantilla, para, estado, fecha; cada fila enlaza a su ficha en Sistema → Emails, donde ya se puede reenviar). En español, como el resto del panel.

## Dependencias nuevas

Ninguna.

## Comprobación de la constitución

- [x] **I. Lighthouse (Rendimiento ≥ 84, resto ≥ 90):** la única plantilla pública nueva es la página de estado, HTML de servidor sin islas. Se añade a `lighthouserc.cjs` en los tres idiomas; el *seed* de CI crea un pedido de muestra con un token fijo para poder medirla (D-8). Al ser `noindex` a propósito, la auditoría `is-crawlable` se excluye en esa URL, como ya se hace en CI.
- [x] **II. Accesibilidad AA:** axe en la página de estado (3 idiomas, móvil y escritorio) y en el detalle del pedido con la sección nueva. Los emails llevan `lang`, `<title>` y texto alternativo, como los de F-006.
- [x] **III. SEO e i18n:** todos los textos en `messages/` (es, en, de); rutas localizadas en `routing.ts`; la página queda fuera de buscadores y del sitemap.
- [x] **IV. Integridad del dominio:** no toca stock ni dinero. El email se encola en la transacción del cambio de estado, así que nunca hay email de un cambio que no se guardó.
- [x] **V. Pruebas:** ver «Pruebas» abajo; cada CA tiene unitaria o de integración y E2E.
- [x] **VI. Seguridad y privacidad:** token de 256 bits, comparado por índice único; la página no enseña datos personales; `no-referrer` para que el token no viaje a la web del transportista; el token no se escribe en logs y la ruta se enmascara en Sentry (`/order/[token]`). El endpoint del panel exige sesión de administrador.
- [x] **VII. Simplicidad:** sin dependencias, sin colas nuevas, sin estados nuevos. Reutiliza la cola de F-006 y las acciones de F-040.
- [x] **VIII. Panel en español / IX. Servidor primero:** la sección del panel va en español; la página pública no añade JavaScript de cliente.

## Decisiones

- **D-1 (propuesta: CA-4 se da por cubierto con F-033, más el enlace al panel).** El aviso de pedido nuevo ya sale desde F-033 con resumen y *packaging*; solo le falta el enlace al pedido. *Alternativa:* rehacer la plantilla aquí (trabajo doble, sin ganancia).
- **D-2 (propuesta: un email de «enviado» por paquete).** Si un pedido sale en dos paquetes, el cliente recibe dos emails, cada uno con sus líneas y su seguimiento; el primero avisa de que el resto llegará aparte. *Alternativa:* un solo email cuando todo ha salido (el cliente no sabría nada del primer paquete).
- **D-3 (propuesta: un solo email de «entregado» por pedido, cuando el pedido entero pasa a `Entregado`).** Es lo que dice CA-2 y evita pedir la opinión dos veces. Un paquete entregado de dos no manda nada.
- **D-4 (propuesta: página de estado con token aleatorio guardado en el pedido).** Las cuentas no existen, así que CA-3 se cumple con la página de estado. Token aleatorio en una columna: se puede regenerar si un cliente lo pide, y no depende de `PAYLOAD_SECRET`. *Alternativa A:* firma HMAC del id (sin columna, pero no se puede invalidar un enlace y rotar el secreto los rompería todos). *Alternativa B:* dejar la página para F-034 y mandar los emails sin enlace (CA-3 quedaría pendiente). Cuando llegue F-034, el email enlazará a la cuenta si el pedido tiene una.
- **D-5 (propuesta: la página de estado no enseña datos personales ni precios).** Quien tenga el enlace ve qué se pidió y por dónde va, nada más. El detalle completo (dirección, importes) queda para la cuenta (F-034) y ya está en el email de confirmación.
- **D-6 (propuesta: columna `order_id` en `emails`).** Hace falta saber qué emails son de un pedido (CA-6). Una columna con índice es más clara y rápida que buscar por el texto de la clave. *Alternativa:* `LIKE 'order-%:{id}%'` sobre la clave (frágil; `order-…:12` casaría con el pedido 123 si no se cuida).
- **D-7 (propuesta: el email sale siempre, sin casilla «avisar al cliente»).** Es lo que dice la spec. El formulario de envío de F-040 ya pide confirmar transportista y líneas. *Alternativa:* una casilla marcada por defecto (útil para pedidos entregados en mano; se puede añadir después sin migración).
- **D-8 (propuesta: pedido de muestra en el *seed* de CI para Lighthouse y E2E de la página de estado).** Solo en CI y en local (nunca en producción): un pedido con token fijo. *Alternativa:* no medir la página con Lighthouse (rompería la regla I).
- **D-9 (propuesta: la opinión se pide «responde a este email», sin enlace ni formulario).** TA-12 ya resuelto así. La respuesta llega al email de contacto de la tienda (`reply-to` de F-006). Las reseñas en la web son F-106.

## Pruebas

- **Unitarias (`lifecycle-emails.test.ts`, plantillas):** plantilla, clave, idioma y destinatario según el evento (CA-1, CA-2, CA-3, CA-5); líneas del paquete y «el resto llega aparte»; con URL, solo con número y sin ninguno de los dos (caso límite); el enlace de la página de estado en los tres idiomas; render de las dos plantillas en es, en y de.
- **Integración (Postgres real):** registrar un envío encola un `order-shipped` con sus datos y `order_id` (CA-1, CA-6); repetir la llamada o registrar dos veces no duplica (CA-5); dos paquetes → dos emails; pasar a entregado por envío y por cambio manual → un solo `order-delivered` (CA-2, CA-5); si la transacción falla, no queda email; el pedido nuevo de F-033 guarda `order_id` y token; la migración rellena tokens y `order_id` en datos antiguos.
- **E2E (Playwright, 3 proyectos):** en el flujo real ya existente (compra de prueba → preparar → enviar → entregar) se comprueba que en Sistema → Emails aparece «en camino» con el seguimiento en el idioma del pedido y luego el de opinión (CA-1, CA-2, CA-3); que el detalle del pedido los lista (CA-6); que el enlace del email abre la página de estado con el estado y el seguimiento correctos, sin datos personales, y que un token inventado da 404 (CA-3); axe en la página de estado y en el panel.
- **Lighthouse:** la página de estado en es, en y de.

## Riesgos y alternativas

| Riesgo | Gravedad | Qué puede pasar | Cómo se evita o se detecta |
|---|---|---|---|
| Envío registrado por error | Media | El cliente recibe «en camino» con un seguimiento equivocado; un email no se puede retirar. | El formulario de F-040 valida transportista y URL. F-040 no permite deshacer un envío; si hace falta corregir, hoy es una nota y un email a mano. Se puede añadir la casilla de D-7 si pasa a menudo. |
| El enlace de estado se reenvía o se filtra | Media | Un tercero ve qué se compró y el seguimiento. | La página no enseña datos personales ni importes (D-5); token de 256 bits; `no-referrer`; `noindex`; el token se puede regenerar. |
| Migración sobre pedidos existentes | Baja | Un pedido antiguo sin token rompería la restricción `NOT NULL`. | La migración rellena antes de poner la restricción; prueba de integración con datos previos. Producción solo tiene pedidos de prueba. |
| Email de «enviado» sale desde el dominio prestado | Baja | Hasta tener dominio propio (N-01, N-11) el remitente es de otro proyecto. | Fuera de esta feature: cambiar `EMAIL_FROM` al verificar el dominio de Sijôu. Hasta entonces, solo compras de prueba. |
| La cola tarda | Baja | El email sale tras la respuesta; si eso falla, lo recoge la tarea de cada 10 minutos. | Comportamiento ya probado en F-006; el panel enseña el estado de cada email (CA-6). |

## Fuera de este plan

- Emails de reserva, de fecha máxima superada y de reembolso (F-060, F-061, F-043).
- Avisos de stock bajo y de caducidad a la tienda (F-014).
- Enlace a la cuenta del cliente (F-034) y reseñas en la web (F-106).
