# F-070 — Revisión OWASP ASVS 4.0.3, nivel 1 (CA-3) y análisis asistido por IA (CA-9, parte sin pagos)

| Campo | Valor |
|---|---|
| Fecha | 21-12-2026 |
| Alcance | Todo lo que existe salvo los pagos: cuenta y acceso de clientes (Better Auth), panel (Payload), endpoints de máquina (cron, webhook de Resend, búsqueda), cabeceras, contenido del panel en la tienda |
| Fuera de alcance | Checkout, webhooks de Stripe, reembolsos y saldo a favor: se revisan con la sesión de pagos (F-042 a F-045) antes de cerrar CA-3 y CA-9 |
| Método | Lectura del código por áreas, con un análisis asistido por IA en paralelo (cuenta y acceso; panel y endpoints). Cada hallazgo se comprobó en el código (y en `node_modules` cuando dependía de Payload, Better Auth o Next.js) antes de aceptarlo |

## Hallazgos y estado

| # | Hallazgo | Sev. | ASVS | Estado |
|---|---|---|---|---|
| H-1 | Redirección abierta tras entrar: `safeNext` aceptaba `/\t/otro.sitio`; el navegador quita el tabulador y llega a `//otro.sitio` | Media | 5.1.5 | ✅ Rechaza caracteres de control (`src/domain/auth/auth.ts`), con prueba unitaria |
| H-2 | El registro solo contaba los fallos: Better Auth nunca falla al registrar, así que se podían crear cuentas y mandar emails a un buzón sin límite | Media | 2.2.1, 11.1.4 | ✅ Cada intento cuenta, por IP y por dirección; también reenviar la verificación y pedir el cambio de contraseña cuentan por dirección (`src/lib/account-actions.ts`), con prueba de integración |
| H-3 | La cookie de sesión del panel no llevaba `Secure` (el valor por defecto de Payload es `false`) | Media | 3.4.1 | ✅ `Secure` en Vercel y en cualquier sitio con HTTPS, `SameSite=Lax` (`src/collections/Users.ts`) |
| H-4 | CSP sin `script-src` | Media | 14.4.3 | ⏳ Es CA-1 (CSP con nonces): obliga a renderizar cada página en cada visita y hay que medir Lighthouse antes. Mitigado: no hay HTML sin escapar salvo el JSON-LD, que escapa `<` |
| H-5 | Contraseñas del panel de 3 caracteres (mínimo de Payload) | Baja | 2.1.1 | ✅ Mínimo de 12 al crearla o cambiarla desde el panel o su API (`src/collections/Users.ts`), con E2E |
| H-6 | Un email con enlace secreto que no llegaba a enviarse (fallido o pendiente) dejaba el enlace legible en el panel: por la API (`data`) y por la vista previa | Baja | 8.3.4 | ✅ `data` nunca sale por la API, la vista previa no muestra emails con enlace secreto y el enlace se borra también cuando el envío se da por fallido (`src/collections/Emails.ts`, `src/lib/email/outbox.ts`), con prueba de integración |
| H-7 | El texto enriquecido de fichas y listados pintaba cualquier esquema de URL (`data:`…) que escribiera quien edita | Baja | 5.3.3 | ✅ `SafeRichText` solo deja http(s), mailto, tel, rutas propias y anclas, como las páginas legales (`src/components/ui/safe-rich-text.tsx`) |
| H-8 | La exportación CSV filtraba con el `where` del navegador saltándose los permisos: se podía adivinar el token secreto de «Mis pedidos» carácter a carácter | Baja | 4.1.3 | ✅ La consulta va con los permisos de la administradora: un campo que nadie puede leer no se puede filtrar (`src/lib/order-management.ts`), con prueba de integración |
| H-9 | Las cachés de la búsqueda se indexaban por el texto tal cual: miles de variantes de una consulta llenaban la caché | Baja | 11.1.4 | ✅ La clave es el conjunto de palabras normalizadas (`searchKey`), con prueba unitaria |
| H-10 | HSTS dependía de Vercel | Info | 14.4.5 | ✅ `Strict-Transport-Security` en `next.config.ts`, con E2E |
| H-11 | Contraseña de cliente de 1 carácter (decisión CA-4 de F-007) y sin comprobación de contraseñas filtradas | Baja | 2.1.1, 2.1.7 | ✅ Decidido por el responsable (21-12-2026): 12 caracteres como mínimo en toda contraseña nueva (F-007 CA-4 cambiado); las anteriores siguen sirviendo para entrar. La comprobación de contraseñas filtradas (2.1.7) queda fuera: obliga a llamar a un servicio externo en cada registro |
| H-12 | Registro previo de una dirección ajena: quien registra `victima@…` con su contraseña y espera a que la víctima pulse «Confirmar» entra en su cuenta y ve sus pedidos como invitada | Baja-media | 2.5.x | ✅ Decidido por el responsable (21-12-2026): el registro solo pide nombre y email; la cuenta se crea, verificada, al elegir la contraseña desde el enlace (F-007 CA-2 cambiado, `src/lib/auth/sign-up.ts`). Una cuenta sin confirmar que hubiera en la dirección se sustituye. Con prueba de integración del ataque |
| H-13 | Cualquiera puede bloquear 15 minutos la entrada de una clienta con 5 contraseñas malas | Baja | 2.2.1 | Aceptado: ASVS lo admite; el bloqueo es corto y no revela nada |

## Comprobado sin hallazgos
- **Sesiones de cliente:** cookie HttpOnly, `SameSite=Lax`, `Secure` con prefijo `__Secure-` en HTTPS, 30 días, se cierran todas al cambiar la contraseña; sin sesión hasta verificar el email.
- **Enumeración de usuarios:** la misma respuesta para email o contraseña incorrectos, en el registro y en reenviar o recuperar.
- **Enlaces de un solo uso:** cambio de contraseña (1 hora) y verificación (1 día) solo se gastan al pulsar un botón, no al abrir el enlace (los antivirus de correo no los gastan).
- **IDOR:** toda acción de la cuenta usa el usuario de la sesión, nunca un id del navegador. Los endpoints del panel comprueban `req.user` (solo administradoras: los clientes entran con Better Auth) y una prueba recorre todas las colecciones, globales y endpoints (CA-4).
- **CSRF:** los cambios son Server Actions (Next.js comprueba el `Origin`); los GET solo leen; orígenes de confianza explícitos (`src/env.ts`).
- **Cachés con datos personales:** las rutas de la cuenta mandan `no-store`; las páginas personales llaman a `connection()`; ningún módulo de cuenta usa `"use cache"`.
- **Inyección SQL:** todo el SQL va con la plantilla `sql` y valores enlazados; no hay `sql.raw` fuera de las migraciones.
- **XSS:** el único `dangerouslySetInnerHTML` es el JSON-LD, que escapa `<`; el albarán escapa su HTML; el CSV neutraliza `= + - @`.
- **Subidas:** solo JPEG, PNG y WebP (sin SVG), convertidas a WebP, 10 MB como máximo; la subida directa a Blob solo para administradoras.
- **Endpoints de máquina:** cron con `CRON_SECRET` (comparación en tiempo constante, rechaza si falta o es corto); webhook de Resend con firma Svix y ventana de 5 minutos; el endpoint de prueba de observabilidad da 404 en producción.
- **Secretos y configuración:** variables validadas al arrancar, sin valores por defecto; una preview no puede usar la base de datos de producción; escaneo de secretos en cada PR (CA-7).
- **Registros:** IP y email solo como HMAC; la sesión no guarda IP ni navegador.

## Pagos: webhooks y endpoints de máquina (CA-8, 21-12-2026)

Revisión del código de cada endpoint que no llama una persona con sesión. Sin hallazgos.

| Endpoint | Protección | Prueba |
|---|---|---|
| `POST /api/webhooks/stripe` | Firma de Stripe sobre el cuerpo sin tocar (`constructEventAsync`, ventana de 5 minutos); sin secreto o con pagos apagados, 503. Solo trata los eventos de `HANDLED_EVENTS` y solo las sesiones de este sitio (`metadata.site`). Los importes se piden a Stripe, no se leen del evento. Idempotente: tabla de eventos de Stripe y un bloqueo por sesión, de modo que `completed` y `async_payment_succeeded` no crean dos pedidos. Un fallo responde 500 sin escribir nada y Stripe reintenta | `route.test.ts` (sin firma, firma mala, cuerpo cambiado, firma caducada, 500 con alerta, 503); E2E del mismo evento dos veces en `checkout.spec.ts` |
| `charge.refunded` (mismo endpoint) | Solo pagos que son pedidos de este sitio (`stripe_payment_intent_id`); los reembolsos se piden a Stripe y cada uno se apunta una sola vez por su id (los nuestros, de reembolsos, cambios y ediciones, ya están apuntados y no cuentan dos veces) | Pruebas de integración de reembolsos y de ediciones |
| `POST /api/webhooks/resend` | Firma Svix con ventana de 5 minutos; sin secreto, todo es 400. Idempotente | Unitarias de `verifyWebhook`; E2E sin firma en `emails.spec.ts` |
| `GET /api/email/process`, `GET /api/stock/daily` | `Authorization: Bearer CRON_SECRET`, en tiempo constante; sin secreto o con uno de menos de 16 caracteres, nadie entra. Se pueden repetir sin efecto doble | Unitarias de `isCronAuthorized`; E2E 401 en `emails.spec.ts` y `offers.spec.ts` |
| `GET /api/checkout/return` | No cambia nada en el servidor: pregunta a Stripe por la sesión y solo vacía el carrito del navegador que la abrió (cookie de checkout) | Integración de checkout (CA-7) |
| Vista previa del panel (`/api/*-preview`) | Solo con sesión del panel (`payload.auth`; los clientes no entran por Payload); la dirección de destino se construye en el servidor | E2E del panel |
| `GET /api/test/observability` | 404 salvo con `OBSERVABILITY_TEST=on` fuera de producción | E2E de observabilidad |

Riesgo aceptado: la página de confirmación muestra el resumen de cualquier sesión de Stripe de este sitio a quien tenga su id (`cs_…`, imposible de adivinar, solo en la URL de vuelta del propio cliente). Muestra los artículos, el total y el email al que se mandó la confirmación, pero no la dirección. El id solo viaja en la URL de vuelta de Stripe al navegador que pagó, y la página no se indexa ni se guarda en caché.

## Pagos: checkout, webhooks, reembolsos, saldo y enlaces de pago (CA-3, CA-9, 21-12-2026)
Revisión asistida por IA, de solo lectura, del checkout (F-033), los webhooks de Stripe, los reembolsos (F-043), el saldo a favor (F-045) y los enlaces de pago de las ediciones (F-042, fase 2), seguida de la comprobación y el arreglo de cada hallazgo. Sin hallazgos altos.

| Id | Hallazgo | Gravedad | ASVS | Estado |
|----|----------|----------|------|--------|
| P-1 | Un enlace de pago se podía pagar dos veces: tras pagar, y antes de que llegara el webhook, la página abría otra sesión de Stripe; el segundo pago se quedaba cobrado sin reembolso | Media | 11.1.1 | ✅ La página dice «en camino» si la última sesión ya está pagada y no abre otra; un segundo pago que llegue igualmente se reembolsa entero, con una clave por sesión (`src/lib/order-payments.ts`), con pruebas de integración |
| P-2 | Si fallaba el reembolso de un pago tardío, el evento ya constaba como tratado y el reintento de Stripe no volvía a reembolsar | Baja-media | 11.1.1 | ✅ El evento solo se anota después del reembolso; si Stripe dice que ya está reembolsado, se da por hecho. Con prueba de integración |
| P-3 | Los reembolsos del panel (F-043) y de las ediciones (F-042) llaman a Stripe dentro de la transacción y antes de las últimas escrituras: si una de ellas fallara, el reembolso quedaría hecho sin constar en el pedido | Baja | 11.1.1 | Aceptado de momento: las escrituras posteriores son inserciones sencillas en el mismo pedido bloqueado; el evento `charge.refunded` de Stripe anota el reembolso en el pedido (F-043 CA-7) y el índice único de `stripe_refund_id` impide contarlo dos veces. Revisar si aparece en las alertas |
| P-4 | Las claves de idempotencia hechas con ids de la base de datos coincidían entre entornos que comparten cuenta de Stripe (previews y staging en modo prueba) | Baja | 11.1.1 | ✅ Llevan un prefijo propio del sitio (`siteKey`, `src/lib/checkout.ts`) |
| P-5 | Un reembolso hecho desde el panel de Stripe tras una edición se perdía si luego la edición se deshacía por falta de pago (se volvía a la foto anterior) | Info | 11.1.1 | ✅ La edición no se deshace: el pago queda «bloqueado» y se avisa a la tienda, que lo cierra desde el panel. Con prueba de integración |
| P-6 | El enlace de pago viaja en la ruta (registros de la plataforma), se guarda en Stripe como `return_url` y abrirlo crea una sesión de Stripe (también lo hacen los antivirus de correo) | Info | 8.3.x | Aceptado: es un enlace de 256 bits que solo paga el pedido, sin datos personales en la página; la clave por minuto limita las sesiones |

### Comprobado sin hallazgos
- **Importes:** el total del checkout se recalcula en el servidor; el del webhook sale de Stripe (sesión y líneas releídas), no del evento ni del navegador; todo en céntimos enteros.
- **Webhooks:** firma comprobada sobre el cuerpo sin tocar; idempotentes (`stripe_events` en la misma transacción, bloqueo por sesión); solo se atienden las sesiones de este sitio (`metadata.site`).
- **Saldo a favor:** cada movimiento toma un bloqueo por email; las reservas se descuentan; nunca queda negativo; el cupón es de un solo uso, caduca y va atado al carrito.
- **Concurrencia:** el webhook, la reversión a los 7 días y las acciones del panel bloquean el pago y el pedido siempre en el mismo orden; el stock solo cambia en transacciones con su movimiento.
- **Enlaces de pago:** 256 bits aleatorios, formato comprobado, 404 en el proxy si no existen; ni el token ni la foto del pedido salen por la API; página `noindex`, sin referer y sin datos personales.
- **Panel:** todas las acciones de pedidos y pagos exigen administradora; los pagos no se crean ni cambian por la API; cada formulario lleva su `requestId` y su clave de Stripe.
- **Endpoints de pagos (CA-8):** ver la sección de webhooks.

## Pendiente para cerrar CA-1
- CSP aplicada (H-4): primero en modo informe; los nonces dependen de la decisión del responsable (plan D-5).
