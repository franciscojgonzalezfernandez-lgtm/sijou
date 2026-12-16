# F-052 — Plan técnico

Estado: Aprobado por delegación (15-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. Las decisiones propias están en «Decisiones» para que pueda revisarlas.

## Resumen técnico
1. Una página fija, `/contacto` (`/contact`, `/kontakt`), con el email de la tienda (Configuración → email de contacto) y el formulario.
2. El formulario se envía con una Server Action. Funciona sin JavaScript; con JavaScript, una isla pequeña lleva el foco al primer error (CA-5).
3. El envío no se guarda en ninguna tabla propia: pone en la cola de emails (F-006) dos mensajes, uno a la tienda y el acuse al cliente, en la misma transacción (CA-4, CA-6).
4. Antispam sin CAPTCHA (CA-3): campo trampa, un sello de tiempo firmado y un límite de envíos por IP que se cuenta en la propia cola de emails.

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | El tiempo mínimo se mide con un sello firmado (HMAC con `PAYLOAD_SECRET`) que el servidor pone en el formulario al pedir la página, dentro de un hueco dinámico (`Suspense`) | La página está en caché: un sello escrito al compilar no serviría. Firmado, un bot no puede inventarlo. Sin JavaScript también funciona |
| D-2 | Tiempo mínimo 3 s; el sello caduca a las 24 h. Límite: 5 envíos por IP y hora | Una persona tarda más de 3 s en escribir; 5 por hora no molesta a nadie real |
| D-3 | La IP no se guarda: se guarda su HMAC dentro de los datos del email a la tienda, y el límite cuenta esos emails de la última hora | Cumple CA-6 y nLPD (mínimo de datos) sin tabla nueva |
| D-4 | Un bot (campo trampa lleno o sello inválido) recibe la misma respuesta de «enviado», sin email. Pasar el límite sí se le dice al cliente, con un mensaje accesible | CA-3 pide no avisar al bot; a una persona que se pasa del límite hay que decirle por qué no sale |
| D-5 | Asuntos: «Un pedido», «Un producto», «Envíos y devoluciones», «Otra consulta». Se traducen en next-intl | Cubren las consultas habituales; la tienda puede pedir otros |
| D-6 | El aviso de privacidad es un texto breve (para qué se usan los datos y cuánto se guardan). El enlace a la política de privacidad lo añade F-053, que crea esa página | Sus textos dependen de N-06; así no queda un enlace roto |
| D-7 | El email a la tienda lleva «responder a» el email del cliente; el resto de emails siguen respondiendo al email de contacto | Es lo que pide CA-4; un cambio de una línea en el envío de la cola |
| D-9 | El acuse de recibo no repite el mensaje ni el nombre: solo da las gracias y confirma que llegó | Cualquiera puede escribir cualquier dirección en el formulario; si el acuse copiara el texto, la tienda reenviaría mensajes ajenos a terceros |
| D-8 | El enlace a «Contacto» va siempre en el pie de página | Es la forma habitual de encontrarlo; no ocupa el menú |

## Modelo de datos
Sin colecciones nuevas. `emails.template` gana `contact-message` y `contact-received`. Una migración que solo añade.

## Rutas, acciones y contratos
- `/[locale]/contact`: página estática con el hueco dinámico del sello.
- Server Action `sendContact(state, formData)`: valida en el servidor, comprueba el antispam, pone los dos emails en la cola y devuelve `{ status: "sent" } | { status: "invalid", errors } | { status: "limited" }`.

## Lógica de dominio (`src/domain/contact/`)
| Archivo | Qué hace |
|---|---|
| `form.ts` | Valida nombre, email, pedido opcional, asunto y mensaje (longitudes, formato) y devuelve los errores por campo |
| `spam.ts` | Sello firmado (crear y comprobar, con reloj inyectado) y decisión antispam: trampa, tiempo mínimo, límite |

## Componentes de interfaz
- Página y formulario: Server Components.
- **Isla `ContactForm`** (`"use client"`, ~2 kB): `useActionState` para mostrar los errores y el «enviado» sin recargar, y llevar el foco al primer error o al mensaje de confirmación. Sin JavaScript, el formulario se envía igual y la respuesta llega en HTML.
- Errores asociados con `aria-describedby` y `aria-invalid`; resumen con `role="alert"`.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse.** Una isla de ~2 kB. La página entra en Lighthouse CI en los 3 idiomas.
- [x] **II. Accesibilidad AA.** Etiquetas visibles, errores asociados y anunciados, foco al primer error, axe en E2E.
- [x] **III. SEO e i18n.** Título, descripción, canonical, `hreflang`, `ContactPage` en datos estructurados. Textos en next-intl.
- [x] **IV. Integridad del dominio.** No toca stock ni dinero.
- [x] **V. Pruebas.** Unitarias de validación y antispam; integración de la cola y del límite; E2E citando CA.
- [x] **VI. Seguridad y privacidad.** Validación en el servidor; IP solo como HMAC; el mensaje vive solo en el registro de emails, que ya se purga (F-006).
- [x] **VII. Simplicidad.** Sin tabla nueva: reutiliza la cola de emails.
- [x] **IX. Servidor primero.** Una sola isla, justificada arriba.

## Riesgos y alternativas
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| Spam que pase las comprobaciones | Media | Límite por IP; si llega, se añade Vercel BotID o Turnstile en otra feature |
| Sin dominio ni Resend (N-01), los emails se capturan y no llegan | Media | Es el comportamiento actual de F-006; se ven en el panel «Emails» |
| La IP del proxy en lugar de la del cliente | Baja | Vercel pone la del cliente en `x-forwarded-for`; se usa la primera |

**Alternativas descartadas:** CAPTCHA visual (lo excluye CA-3); guardar los mensajes en una colección (lo excluye CA-6).
