# F-006 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (06-12-2026). En curso |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-006-emails` |

## Resumen técnico
Una **bandeja de salida** (patrón *outbox*, ADR-07): la acción de negocio guarda el email que hay que mandar **en su misma transacción** (CA-2), y un proceso aparte lo envía con **Resend**, con reintentos (CA-3) y una clave de idempotencia (CA-4). Si el proveedor falla o la función se corta, el email sigue en la tabla y se reintenta. Nada se pierde.

- **Encolar:** `enqueueEmail(tx, …)` en `src/lib/email/outbox.ts` es un `INSERT … ON CONFLICT (idempotency_key) DO NOTHING` en SQL, como el stock de F-013. Se puede llamar con la transacción de quien encola (F-033, F-014…) o sin ella.
- **Enviar:** `processOutbox()` toma los emails pendientes con `FOR UPDATE SKIP LOCKED`, los reserva unos minutos, los compone con su plantilla en el idioma del destinatario y los entrega al proveedor. Se lanza de dos formas (D-3):
  - justo después de encolar, con `after()` de Next, para que el email salga en segundos;
  - cada 10 minutos, con una tarea programada de Vercel, que recoge los reintentos y los envíos que se quedaron a medias.
- **Plantillas:** React Email, solo en el servidor (no añaden nada al JavaScript de la tienda). Tienen un marco común de cabecera y pie (CA-5), versión en texto plano y los textos en los mensajes de next-intl (es, en, de). Se componen **al enviar**, a partir de los datos guardados (D-5).
- **Captura (CA-7):** fuera de producción, y en producción hasta que el dominio esté verificado (N-01), los emails no salen. Quedan en la tabla con el estado **Capturado** y se pueden ver en el panel tal como llegarían (D-4).
- **Panel (CA-6):** la colección **Emails** (grupo Sistema) lista los envíos con su destinatario, plantilla, idioma, asunto, estado y fecha. Tiene una vista previa del email, el botón **Reenviar** y el botón **Enviar email de prueba** (D-10).
- **Rebotes:** un webhook de Resend, con su firma verificada, marca el email como rebotado y ya no se reintenta (caso límite de la spec).
- **Alertas:** un email que agota sus reintentos se marca como fallido y llama a `reportAlert("email-failed")` de F-005 (CA-3; F-005 D-5).

F-006 **no envía todavía ningún email de negocio**: deja la base para F-007, F-014, F-033, F-041, F-052 y F-063. El único email «real» que gana es el de **restablecer la contraseña del panel**, que hoy no funciona en producción porque Payload no tiene adaptador de email (D-6).

## Modelo de datos

### Colección `emails` («Emails», grupo **Sistema**)
| Campo | Tipo | Notas |
|---|---|---|
| `idempotencyKey` | text, único, indexado | CA-4. La pone quien encola: `order-confirmation:<orderId>`, `stock-low:<variantId>:<día>`… |
| `template` | select | Identificador de la plantilla (`test`, `admin-password-reset`; las features siguientes añaden las suyas). |
| `locale` | select `es`/`en`/`de` | Idioma del destinatario (RF-I18N-04). |
| `to` | email | Un destinatario por email. |
| `data` | json | Lo que necesita la plantilla: ids y valores ya calculados, nunca HTML. |
| `subject` | text | Asunto compuesto. Se guarda al enviar o capturar, para la lista del panel. |
| `status` | select | `pending`, `sending`, `sent`, `captured`, `failed`, `bounced`. |
| `attempts` | number | Intentos hechos. |
| `nextAttemptAt` | date, indexado | Cuándo toca el siguiente intento. |
| `lockedUntil` | date | Reserva del envío en curso. Si la función muere, al pasar esta hora otro proceso lo retoma. |
| `lastError` | text | Último error del proveedor, sin datos personales (`scrubString` de F-005). |
| `providerId` | text | Id del email en Resend: enlaza los webhooks de rebote. |
| `sentAt` | date | |
| `resendOf` | relationship → `emails` | Reenvío de otro email (D-8). |
| `sensitive` | checkbox, oculto | El cuerpo lleva un secreto (un enlace de restablecer contraseña): `data` se vacía al enviarlo y no se puede reenviar (D-6). |
| `createdAt` | date | |

- **Acceso:** solo administradores pueden leer. Nadie crea, edita ni borra por la API ni por el panel: escribe solo `src/lib/email/outbox.ts`, como con los movimientos de stock. Reenviar y enviar la prueba son endpoints propios (abajo).
- **Migración `add_emails`:** la tabla, un índice único en `idempotency_key` y un índice en `(status, next_attempt_at)` para la cola.
- **Retención (D-9):** la tarea diaria borra los emails de más de 12 meses. Son datos personales (destinatario y contenido) que ya no hacen falta.

## Reglas (`src/domain/email/`, 100 % de ramas)
- `retryDelay(attempt)`: espera creciente entre intentos (CA-3): 10 min, 30 min, 1 h, 3 h y 12 h. El primer envío más 5 reintentos cubren unas 17 horas, suficientes para una caída larga de Resend. Con el sexto fallo, `failed`.
- `classifyFailure(result)`: `retry` para errores de red, 429 y 5xx; `permanent` para el resto de 4xx (dirección mal formada, remitente no verificado), que pasa a `failed` sin reintentar y avisa.
- `nextState(row, outcome, now)`: el estado siguiente de un email (enviado, reintentar con su fecha, fallido, rebotado). Es una función pura que usan el proceso de envío y el webhook.
- `deliveryMode(env)`: `deliver` solo con `VERCEL_ENV=production`, `EMAIL_DELIVERY=on`, `RESEND_API_KEY` y `EMAIL_FROM`. En cualquier otro caso, `capture` (CA-7, D-4).
- `verifyWebhook(headers, body, secret, now)`: firma de Svix (HMAC-SHA256 de `id.timestamp.body`, con hasta 5 minutos de margen, comparación en tiempo constante).
- `isValidLocale`, `isTemplateId`: validación de lo que se encola.

## Servidor (`src/lib/email/`)
- **`outbox.ts`:**
  - `enqueueEmail({ key, template, locale, to, data, sensitive }, tx?)` → `{ id, created }`. `created` es `false` si la clave ya existía (CA-4). Valida plantilla, idioma y email antes de insertar. Sin `tx`, abre la suya. Tras el commit, pide un `after(processOutbox)` si está dentro de una petición.
  - `processOutbox({ limit = 20, now })`: reserva los emails pendientes con `FOR UPDATE SKIP LOCKED`, pone `lockedUntil = now + 5 min`, compone y entrega cada uno, y guarda el resultado con `nextState`. Un email que falla no detiene al resto.
  - `resendEmail(id, actor)`, `markBounced(providerId, kind)` y `purgeOld(now)`.
- **`provider.ts`:** `ResendProvider` (un `fetch` a `https://api.resend.com/emails` con la cabecera `Idempotency-Key` = id del email + intento, para que un reintento tras un corte no envíe dos veces) y `CaptureProvider` (no envía; devuelve `captured`). Sin SDK (D-2).
- **`render.ts`:** `renderEmail(template, locale, data)` → `{ subject, html, text }` con `@react-email/render` (HTML y texto plano). Los textos salen de `getTranslations({ locale, namespace: "Email" })`.
- **Remitente y respuestas (CA-8):** `from` = `EMAIL_FROM` (`Sijôu <hello@<dominio>>`, se fija con N-01); `replyTo` = el email de contacto de Configuración (F-018), o `EMAIL_FROM` si está vacío.

## Rutas y tareas
- **`GET /api/email/process`** (tarea programada cada 10 min, ADR-07): `processOutbox()` hasta vaciar la cola o agotar 50 s. Una vez al día (la primera ejecución después de las 03:00 de Zúrich) también llama a `purgeOld()`. Exige `Authorization: Bearer ${CRON_SECRET}`; sin él responde 401. Se declara con Vercel Schedules en `vercel.json`, solo en producción (en los previews los emails se capturan y nadie los espera).
- **`POST /api/webhooks/resend`:** verifica la firma (`RESEND_WEBHOOK_SECRET`). Con `email.bounced` o `email.complained`, marca el email como `bounced`. Es idempotente: un evento repetido no cambia nada. Responde 400 si la firma no vale y 200 en el resto de casos, para que Resend no reintente eventos de emails que no son nuestros.
- **Endpoints de la colección `emails`** (solo administradores, con registro de auditoría):
  - `POST /api/emails/:id/resend`: crea una copia pendiente enlazada al original (D-8). Se rechaza si es `sensitive`.
  - `POST /api/emails/test`: `{ locale }` → encola la plantilla `test` a la dirección del administrador que la pide (D-10).
- **Payload:** `email: outboxEmailAdapter()` en `payload.config.ts`. Payload le pasa los emails ya compuestos de su autenticación, y el adaptador los encola como `admin-password-reset` (D-6). `Users.auth.forgotPassword.generateEmailHTML/Subject` usan la plantilla propia, en español.

## Plantillas (`src/emails/`)
- **`layout.tsx`** (CA-5): `<Html lang>` y `<Head>` con `color-scheme`. Lleva:
  - una cabecera con el logotipo en PNG (alojado en la tienda, con `alt` = «Sijôu»);
  - un cuerpo de ancho máximo 600 px y texto de 16 px como mínimo;
  - un pie con el nombre de la tienda, el email de contacto y la dirección del Impressum (Configuración), más una línea que explica por qué se recibe el email.

  Usa tablas de maquetación con `role="presentation"`, colores de la marca con contraste AA y ningún texto dentro de imágenes. Todos los textos salen de los mensajes.
- **`test.tsx`:** «Email de prueba de Sijôu» con el idioma y la fecha. Sirve para comprobar el dominio (CA-1) y para el E2E.
- **`admin-password-reset.tsx`:** el enlace para restablecer la contraseña, en español (el panel está en español).
- **Textos:** el espacio de nombres `Email` en `messages/{es,en,de}.json` (cabecera, pie, asuntos y cuerpos), salvo `admin-password-reset`, que vive en el código del panel en español, como el resto del panel.
- **Vista previa:** `pnpm email:preview` (`react-email dev`, solo desarrollo) para diseñar las plantillas. El panel también muestra la vista previa de cada email (abajo).

## Panel (CA-6)
- **Lista:** fecha, destinatario, plantilla, idioma, asunto, estado (con etiqueta de color y texto) e intentos. Filtros por estado y plantilla; orden por fecha descendente.
- **Detalle (solo lectura):**
  - todos los campos;
  - una **vista previa** con el HTML compuesto en un `<iframe sandbox srcdoc>` y la versión en texto plano;
  - el último error;
  - el enlace al original si es un reenvío;
  - el botón **Reenviar**, con confirmación, que no aparece si el email es `sensitive`.
- **«Enviar email de prueba»:** en la lista, con un `<select>` de idioma. Envía o captura un email de prueba a la dirección del administrador.
- Componentes de cliente del panel: `EmailPreview`, `ResendButton` y `TestEmailButton`. Son solo del panel, así que no cuentan para el presupuesto de la tienda.

## Dependencias nuevas
| Paquete | Por qué | Peso en la tienda |
|---|---|---|
| `@react-email/components` | CA-5: componentes de email probados en los clientes de correo (Outlook, Gmail, Apple Mail). Es lo que pide ADR-07. | 0: solo servidor. |
| `@react-email/render` | HTML y texto plano a partir de los componentes. | 0: solo servidor. |
| `react-email` (dev) | Vista previa en local de las plantillas. | 0: solo desarrollo. |

Resend se usa por su API REST con `fetch`, sin SDK (D-2). La firma de Svix se verifica con `node:crypto`. Las versiones se eligen respetando `minimumReleaseAge` (14 días).

## Configuración (variables de entorno)
| Variable | Dónde | Para qué |
|---|---|---|
| `RESEND_API_KEY` | Vercel, Production | **Secreto.** Lo pone una persona en el panel de Vercel. |
| `RESEND_WEBHOOK_SECRET` | Vercel, Production | **Secreto.** Firma de los webhooks de rebote. |
| `CRON_SECRET` | Vercel, Production | **Secreto.** Protege `/api/email/process`. |
| `EMAIL_FROM` | Vercel, Production | `Sijôu <hello@<dominio>>` (N-01). |
| `EMAIL_DELIVERY` | Vercel, Production | `on` cuando el dominio esté verificado en Resend (CA-1). Hasta entonces, todo se captura. |

`src/env.ts` valida el formato de `EMAIL_FROM` si está. Los secretos no se validan más allá de existir cuando `EMAIL_DELIVERY=on`.

## Decisiones (aprobadas el 06-12-2026)
- **D-1 (propuesta: la bandeja de salida es una colección de Payload escrita con SQL):** igual que los lotes y los movimientos de F-013. El panel la lista gratis, y la escritura en SQL permite encolar dentro de la transacción de quien llama (CA-2) y bloquear filas con `SKIP LOCKED`, cosas que la Local API de Payload no hace. *Alternativa:* la cola de trabajos de Payload (`jobs`): no admite la transacción de otro ni la clave de idempotencia propia.
- **D-2 (propuesta: Resend por REST, cuenta de la clienta, región UE):** igual que Vercel (N-03) y Sentry (N-10), la cuenta es de la clienta. El dominio se registra en la región **eu-west-1** (Irlanda), por la nLPD y el RGPD. Plan gratuito (3.000 emails al mes, 100 al día), que basta al principio. Nueva tarea no técnica **N-11**: crear la cuenta, añadir el dominio y poner los registros DNS (SPF, DKIM, DMARC) que da Resend. Va junto con N-01. *Alternativa:* el SDK `resend` (una dependencia más para una sola llamada HTTP).
- **D-3 (propuesta: enviar al momento y reintentar cada 10 minutos):** `after()` manda el email en cuanto se confirma la transacción, y la tarea programada de 10 minutos (ADR-07) recoge los reintentos y los envíos cortados. La espera entre intentos es de 10 min, 30 min, 1 h, 3 h y 12 h. *Alternativa:* solo la tarea programada (hasta 10 minutos de retraso en cada confirmación de pedido).
- **D-4 (propuesta: capturar salvo con el interruptor `EMAIL_DELIVERY=on` en producción):** CA-7 pide que en local y en los previews no salga nada. Producción también captura hasta que el dominio esté verificado (N-01, N-11). Así la base se puede fusionar ya, y el panel enseña cada email como llegaría. Los capturados no se envían después solos: al activar el envío, solo salen los nuevos. Los antiguos se pueden reenviar a mano. *Alternativa:* en los previews, enviar solo a una lista de direcciones permitidas (más configuración, y CA-7 dice que se capturen).
- **D-5 (propuesta: se guardan los datos y se compone al enviar):** la tabla guarda `template`, `locale` y `data`, no el HTML. Un reintento o un reenvío usa la plantilla actual, la tabla ocupa menos y no duplica texto. El asunto se guarda al componer, para la lista del panel. *Alternativa:* guardar el HTML al encolar (lo enviado no cambiaría nunca, pero ocupa más y obliga a componer dentro de la transacción de negocio).
- **D-6 (propuesta: los emails de Payload pasan por la bandeja de salida):** hoy, «¿Olvidaste tu contraseña?» del panel no envía nada en producción, porque Payload solo escribe en la consola. Con el adaptador `outboxEmailAdapter`, Payload encola su email como cualquier otro, con plantilla propia en español. Como lleva un enlace secreto, el email es `sensitive`: sus datos se vacían al enviarlo y no se puede reenviar. Además es la acción real que prueba el E2E de la spec.
- **D-7 (propuesta: los rebotes no avisan; los fallos sí):** un rebote (`email.bounced`) o una queja de spam (`email.complained`) marca el email como `bounced`, sin reintentos y sin alerta: suele ser una dirección mal escrita del cliente, no una avería. Se ve en el panel con su filtro. Los fallos de verdad (reintentos agotados o un error permanente del proveedor) pasan a `failed` y avisan con `reportAlert("email-failed")` (F-005). *Alternativa:* avisar también de los rebotes (más ruido).
- **D-8 (propuesta: reenviar crea una copia enlazada):** «Reenviar» no reutiliza la fila: crea una nueva, pendiente, con la clave `<clave>#reenvío-<n>` y `resendOf` apuntando al original. Así el historial cuenta lo que pasó, y la idempotencia del original no bloquea el reenvío. Queda en el registro de auditoría.
- **D-9 (propuesta: borrar a los 12 meses):** los emails guardan datos personales (destinatario y contenido). La tarea diaria borra los que tienen más de 12 meses, de forma automática y sin papelera. Es un borrado permanente, pero es la política de retención que se aprueba aquí, no un borrado puntual. *Alternativa:* conservarlos hasta que F-034 (exportar y borrar datos del cliente) los gestione.
- **D-10 (propuesta: botón «Enviar email de prueba» en el panel):** envía la plantilla `test` en el idioma elegido a la dirección del administrador. Sirve para comprobar el dominio y la llegada a la bandeja de entrada, no al spam (CA-1), después de N-01, y para revisar las plantillas en cada idioma. Mientras se capture, se ve en la vista previa del panel.

## Comprobación de la constitución
- [x] **I. Lighthouse:** sin cambios en las plantillas públicas. React Email y el envío solo corren en el servidor.
- [x] **II. Accesibilidad:** los emails tienen `lang`, tablas de maquetación con `role="presentation"`, `alt` en el logotipo, texto de 16 px como mínimo, contraste AA y versión en texto plano (CA-5). En el panel, la vista previa es un `iframe` con `title` y los botones son nativos, con su confirmación. axe en el E2E del panel.
- [x] **III. SEO e i18n:** sin URL pública nueva. Los textos de los emails salen de los mensajes de next-intl en es, en y de. El email de contraseña del panel está en español, como el resto del panel.
- [x] **IV. Integridad del dominio:** el email se encola en la transacción de negocio (CA-2). No toca stock ni dinero. El webhook de Resend verifica la firma y es idempotente, como exige la constitución a los webhooks de Stripe.
- [x] **V. Pruebas:** unitarias al 100 % de ramas de `src/domain/email/`, integración con Postgres y E2E (abajo).
- [x] **VI. Seguridad y privacidad:**
  - los secretos solo están en Vercel;
  - la tabla solo la leen administradores;
  - los enlaces secretos se borran tras el envío (D-6);
  - los errores se guardan sin datos personales;
  - los emails se borran a los 12 meses (D-9);
  - la tarea programada exige `CRON_SECRET`;
  - Resend, en la región UE, se anota como encargado del tratamiento para F-053.
- [x] **VII. Simplicidad:** una tabla, un proveedor sin SDK, dos rutas y una tarea programada. Sin colas externas ni Vercel Workflow (ADR-07 lo deja para cuando crezca la lógica).

## Pruebas
- **Unitarias (`src/domain/email/*.test.ts`, 100 % de ramas):**
  - `retryDelay` en cada intento, con el sexto fallo como final (CA-3);
  - `classifyFailure`: red, 429, 5xx, 4xx;
  - `nextState`: enviado, reintento, fallido, error permanente, rebote, y un rebote que llega después de un reintento;
  - `deliveryMode` con cada combinación de variables (CA-7);
  - `verifyWebhook`: firma buena, mala, caducada y con varias firmas en la cabecera.
- **Unitarias de plantillas (`src/emails/*.test.tsx`):** cada plantilla en es, en y de tiene el `lang`, el asunto y el pie en su idioma y una versión en texto plano no vacía (CA-5). Además, sin claves de mensajes que falten.
- **Integración (Postgres real, `src/lib/email/outbox.integration.test.ts`):**
  - encolar dentro de una transacción que se deshace → no queda ningún email (CA-2);
  - la misma clave dos veces → una fila, y la segunda llamada devuelve `created: false` (CA-4);
  - un proveedor falso que falla 6 veces → los intentos y las fechas de reintento son las de `retryDelay`, y al final queda `failed` y se llama a `reportAlert` (CA-3);
  - un 422 → `failed` sin reintentos;
  - una reserva caducada → otro proceso retoma el email;
  - dos `processOutbox` a la vez no envían el mismo email dos veces (`SKIP LOCKED`, CA-4);
  - un rebote por webhook → `bounced`, y ya no se reintenta;
  - `purgeOld` borra solo los de más de 12 meses;
  - un email `sensitive` vacía sus datos al enviarse y su reenvío se rechaza.
- **E2E (móvil y escritorio, axe):**
  - **HU-2, CA-6, CA-7:** en el panel, abrir **Emails** y enviar un email de prueba en alemán → aparece **Capturado** con el asunto en alemán; su vista previa tiene `lang="de"` y el pie en alemán. Reenviarlo → aparece una copia enlazada.
  - **D-6:** en la pantalla de entrada del panel, «¿Olvidaste tu contraseña?» con el administrador de prueba → aparece un email `admin-password-reset` capturado, en español, y sin botón de reenviar.
  - **Rutas:** `/api/email/process` sin el secreto → 401; `/api/webhooks/resend` con una firma mala → 400.
- **Manual tras N-01 y N-11 (se anota en la spec al verificar):**
  - los registros SPF, DKIM y DMARC salen verificados en Resend, y DMARC pasa en las cabeceras de un email real (CA-1);
  - el email de prueba llega a Gmail y a Outlook en la bandeja de entrada, no en spam;
  - las respuestas llegan al email de contacto (CA-8);
  - un rebote de prueba (`bounced@resend.dev`) queda como **Rebotado**.

## Tareas
1. Añadir N-11 al BACKLOG y unirla a N-01 (D-2).
2. `src/domain/email/` y sus pruebas.
3. Colección `emails`, migración y `src/lib/email/outbox.ts` con sus pruebas de integración (CA-2, CA-3, CA-4).
4. Proveedores (Resend y captura), `deliveryMode` y las variables en `src/env.ts` y `.env.example` (CA-7, CA-8).
5. Plantillas, marco común y mensajes es/en/de (CA-5).
6. Ruta de la tarea programada y `vercel.json`, webhook de Resend (CA-3, rebotes).
7. Panel: lista, detalle con vista previa, Reenviar, email de prueba y auditoría (CA-6, D-8, D-10).
8. Adaptador de Payload y plantilla de contraseña del panel (D-6).
9. E2E y `docs/emails.md` (cómo verificar el dominio, variables y comprobación).
10. Tras N-01 y N-11: poner las variables en Vercel (los secretos, el usuario), `EMAIL_DELIVERY=on`, la comprobación manual y el estado «Hecha».

## Riesgos y alternativas
- **N-01 y N-11 bloquean CA-1:** sin dominio no se puede verificar SPF, DKIM ni DMARC, ni enviar a clientes. El código se fusiona antes, en modo captura (D-4). F-006 queda «Hecha» solo tras la comprobación manual, como F-005 con N-10.
- **Límites del plan gratuito de Resend (100 emails al día):** al lanzar puede quedarse corto con la confirmación, el envío y la entrega de cada pedido. Si se acerca, se pasa al plan Pro. Un 429 se reintenta (`classifyFailure`), así que no se pierde ningún email.
- **La tarea programada se pierde una ejecución:** la siguiente recoge lo pendiente. La reserva de 5 minutos evita los dobles envíos, y la `Idempotency-Key` de Resend también.
- **Vercel Schedules está en beta:** si falla, se pasa a `crons` en `vercel.json` (el sistema anterior, que sigue funcionando) sin tocar el código.
- **Clientes de correo antiguos (Outlook de escritorio):** React Email usa tablas y estilos en línea por eso. Se revisa la vista previa en Outlook en la comprobación manual.
- **Emails en spam al principio:** un dominio nuevo no tiene reputación. DMARC empieza en `p=none` y se endurece (`quarantine`) tras unas semanas sin problemas. Va en `docs/emails.md`.

## Notas de la implementación (06-12-2026)
- **Tarea programada con `path`, no con `function`:** el skill de Vercel Schedules prefiere `function`, pero exige la ruta de la función en `.vercel/output`, que en Next.js no se puede comprobar sin `vercel build`. Se usa `path` (`/api/email/process`, `GET`) protegido con `CRON_SECRET` (mínimo 16 caracteres, comparación en tiempo constante). Sin `CRON_SECRET`, la ruta responde 401 siempre.
- **Sin registro de auditoría:** el campo **Pedido por** (`requestedBy`) guarda quién pidió el reenvío o la prueba. El registro de auditoría de F-012 está pensado para cambios de datos editables, y la colección `emails` es de solo lectura.
- **Cabecera de texto en vez de logotipo:** el email lleva la marca como texto («Sijôu»), sin imagen. Una imagen necesita una URL pública estable, que llega con el dominio (N-01).
- **Datos secretos borrados también al capturar:** el cuerpo de un email `sensitive` (el enlace de restablecer contraseña) se borra al pasar a `sent` **o** `captured`. Fuera de producción el enlace solo se ve en la vista previa hasta que se procesa, es decir, casi nunca. Restablecer la contraseña del panel por email solo funcionará de verdad tras N-01 y N-11; mientras, lo hace el técnico.
- **Enlace de restablecer desde `NEXT_PUBLIC_SITE_URL`:** no desde la cabecera `Host` de la petición, para que nadie pueda apuntar el enlace a otro sitio (envenenamiento del restablecimiento).
- **`EMAIL_FROM` no se valida en `src/env.ts`:** es opcional y solo cuenta con el resto de variables de entrega (`deliveryMode`). Sin él, todo se captura.
- **Limpieza en cada ejecución:** `purgeOld` corre en cada pasada de la tarea programada, no una vez al día: es un `DELETE` por índice y casi nunca borra nada.
- **Selects nativos en el detalle:** los selects de solo lectura de Payload (react-select) fallan axe (`aria-hidden-focus`); se usa `NativeSelect`, como en Auditoría.
- **Vista previa:** `<iframe sandbox="">` sin scripts ni mismo origen. axe no puede entrar en ese marco, así que `visit()` admite `exclude` y el E2E audita el HTML del email en una página aparte. Así se encontró que faltaba `<title>`: ahora el asunto es el título del documento.
- **Email de prueba:** tras crearlo, la lista se refresca con `router.refresh()` (no recarga la página) para no perder el mensaje de confirmación.
- **E2E de restablecer contraseña:** Payload solo permite una petición cada 15 s por usuario. La prueba corre en un solo dispositivo y espera si la anterior fue hace menos de 15 s.
