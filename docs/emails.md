# Emails transaccionales (F-006)

Todos los emails de la tienda pasan por una **cola de envíos** (outbox) en la base de datos: la colección **Emails** del panel (grupo Sistema). Cada email queda registrado con su destinatario, plantilla, idioma, asunto, estado e intentos.

## Cómo funciona
1. El código que quiere enviar un email llama a `enqueueEmail()` (`src/lib/email/outbox.ts`), **dentro de su transacción** cuando la hay (por ejemplo, la del pedido). Si la transacción se deshace, el email no existe.
2. Cada email tiene una **clave de idempotencia**: la misma clave dos veces es un solo email.
3. Justo después de la respuesta (`after()`), y además **cada 10 minutos** (tarea programada de Vercel, `vercel.json`), `processOutbox()` toma los emails pendientes, los compone con su plantilla en el idioma del destinatario y los entrega a Resend.
4. Si Resend falla (red, 429 o 5xx), el email se reintenta a los 10 min, 30 min, 1 h, 3 h y 12 h. Tras 6 intentos, o ante un error permanente (otro 4xx), pasa a **Fallido** y llega una alerta a Sentry (`email-failed`, F-005).
5. Si Resend avisa de un **rebote** o una queja de spam (webhook), el email pasa a **Rebotado** y no se reintenta.
6. Los emails de más de 12 meses se borran solos.

## Estados
| Estado | Significado |
|---|---|
| Pendiente | En cola, o esperando el siguiente reintento (ver «Próximo intento»). |
| Enviando | Un proceso lo está enviando (reserva de 5 minutos). |
| Enviado | Resend lo aceptó. |
| Capturado | No salió: fuera de producción, o sin el dominio configurado. Se ve en la vista previa. |
| Fallido | Se agotaron los reintentos o el error es permanente. Ver «Último error». |
| Rebotado | La dirección no existe o el cliente lo marcó como spam. |

## Panel
- **Vista previa:** el email tal como llega, en un marco aislado.
- **Reenviar:** crea una copia pendiente, enlazada al original («Reenvío de»). Los emails con un enlace secreto (restablecer contraseña) no se pueden reenviar y su contenido se borra al enviarlos.
- **Enviarme un email de prueba:** en la lista, elige idioma y lo envía a tu dirección. Sirve para comprobar el dominio y cada idioma.

## Captura y envío real
Los emails **solo salen** en producción (`VERCEL_ENV=production`) y con estas tres variables:

| Variable | Valor | Dónde |
|---|---|---|
| `EMAIL_DELIVERY` | `on` | Vercel, Production |
| `EMAIL_FROM` | `Sijôu <hola@dominio-verificado>` | Vercel, Production |
| `RESEND_API_KEY` | clave de envío de Resend (**secreto**) | Vercel, Production |

Sin ellas, todo se **captura**: se registra y se ve en el panel, pero no sale. Así las previews y el desarrollo local nunca escriben a clientes.

Además, en todos los entornos con la tarea programada:

| Variable | Valor |
|---|---|
| `CRON_SECRET` | cadena aleatoria de 16 caracteres o más (**secreto**). Vercel la manda en cada llamada de la tarea programada. |
| `RESEND_WEBHOOK_SECRET` | secreto del webhook de Resend (`whsec_…`, **secreto**). Sin él, el webhook rechaza todo con 400. Solo Production. |

Las respuestas de los clientes van al **email de contacto** de Configuración (cabecera `Reply-To`).

## Activar el envío real (tras N-01 y N-11)
1. **Resend (cuenta de la clienta, región UE):** añadir el dominio y copiar los registros DNS que propone (SPF, DKIM y MX de retorno).
2. **DNS:** crear esos registros y uno DMARC: `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<email de contacto>`. Pasadas unas semanas sin problemas, subir a `p=quarantine`.
3. Esperar a que Resend marque el dominio como **Verified**.
4. **Resend → API Keys:** crear una clave con permiso *Sending access* solo para ese dominio. Ponerla en Vercel como `RESEND_API_KEY` (la pone la clienta o el técnico, nunca en el repositorio).
5. **Resend → Webhooks:** añadir `https://<dominio>/api/webhooks/resend` con los eventos `email.bounced` y `email.complained`. Copiar el *signing secret* a Vercel como `RESEND_WEBHOOK_SECRET`.
6. En Vercel, Production: `EMAIL_FROM` y `EMAIL_DELIVERY=on`. Volver a desplegar.
7. **Comprobación manual:**
   - Enviarse un email de prueba en cada idioma: llega a la bandeja de entrada de Gmail y de Outlook, no a spam.
   - En las cabeceras del email recibido: `spf=pass`, `dkim=pass`, `dmarc=pass`.
   - Responder al email: la respuesta llega al email de contacto.
   - Un envío a `bounced@resend.dev` (por ejemplo, desde un pedido de prueba) queda como **Rebotado**.
8. Anotar el resultado en la spec y marcar F-006 como «Hecha».

## Emails de un pedido (F-033, F-041)

| Email | Cuándo sale | A quién | Clave |
|---|---|---|---|
| Confirmación de pedido | Al crearse el pedido (pago recibido) | Cliente, en su idioma | `order-confirmation:<pedido>` |
| Pedido nuevo | Al crearse el pedido | Tienda, en español, con enlace al pedido en el panel | `order-new-admin:<pedido>:<dirección>` |
| Pedido en camino | Al registrar cada envío en el panel | Cliente: líneas del paquete, transportista y seguimiento | `order-shipped:<pedido>:<envío>` |
| Pedido entregado | Cuando el pedido entero pasa a «Entregado» | Cliente: gracias y petición de opinión (responde al email) | `order-delivered:<pedido>` |
| Reserva vencida: esperar o cancelar (F-061) | La tarea diaria, al día siguiente de la fecha máxima | Cliente, con dos enlaces a la página donde confirma su elección | `reservation-overdue:<línea>:<fecha>` |
| Nueva fecha de una reserva (F-061) | Al poner la nueva fecha en el panel «Reservas» | Cliente, solo si eligió esperar | `reservation-new-date:<línea>:<fecha>` |

- Cada uno se encola **en la misma transacción** que el cambio que cuenta; la clave impide que salga dos veces.
- Los del cliente llevan el enlace **«Mis pedidos»** (`/es/mis-pedidos/<secreto>`, `/en/my-orders/…`, `/de/meine-bestellungen/…`): una página sin cuenta con el estado y el seguimiento de ese pedido y de los demás pedidos del mismo email, sin datos personales ni importes. El secreto se guarda en el pedido (`accessToken`) y la API de pedidos no lo devuelve.
- La confirmación y «en camino» enseñan la **primera foto del producto** junto a cada línea, en el tamaño JPEG `email` de la foto (los demás tamaños son WebP, que Outlook no pinta). Fotos subidas antes de F-041: `pnpm media:sizes` les añade ese tamaño.
- El detalle de cada pedido en el panel lista sus emails (sección «Emails enviados»), con enlace a cada uno para verlo o reenviarlo.

## Añadir una plantilla (features siguientes)
1. Añadir el id a `TEMPLATE_IDS` y su etiqueta a `TEMPLATE_LABELS` (`src/domain/email/outbox.ts`).
2. Escribir la plantilla en `src/emails/templates.tsx`, con sus textos en `messages/{es,en,de}.json` (namespace `Email`).
3. `pnpm generate` y `pnpm migrate:create` (la columna `template` es un enum de Postgres).
4. Encolarla con `enqueueEmail(payload, { key, template, locale, to, data, orderId }, tx)`, con una clave estable (por ejemplo `order-shipped:<pedido>:<envío>`). Con `orderId`, el email aparece en el detalle de ese pedido.

## Probar en local
- `pnpm test:integration` comprueba la cola contra Postgres (transacción, idempotencia, reintentos, reservas, rebotes, limpieza).
- Ver una plantilla: crear un email de prueba en el panel y abrirlo.
- Llamar a la tarea programada a mano: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/email/process`.
