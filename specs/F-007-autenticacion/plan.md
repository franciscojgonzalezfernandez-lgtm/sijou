# F-007 — Plan técnico

Estado: Aprobado por delegación (16-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. ADR-04 dejaba la elección entre Payload y Better Auth a una prueba de concepto; la prueba confirmó Better Auth (D-1).

## Resumen técnico
1. **Better Auth** para los clientes, con sus tablas en nuestra base de datos y su propia cookie. Los administradores siguen con la auth de Payload.
2. Pantallas propias en la tienda: entrar, crear cuenta, verificar email, recuperar y cambiar la contraseña, cerrar sesión. Server Actions con mejora progresiva: funcionan sin JavaScript.
3. Los emails de verificación y recuperación salen por la cola de F-006, en el idioma de la persona.
4. Límites de intentos por cuenta y por IP (tabla propia, D-7).
5. Al entrar, el carrito de invitado se fusiona con el de la cuenta (`mergeCarts`, F-030).
6. **Fase 2**, bloqueada por credenciales: Google y Apple para clientes, y Google para administradores.

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | **Better Auth** para clientes (ADR-04), no una segunda colección de auth de Payload | Prueba de concepto: con clientes en la auth de Payload, `req.user` sería también un cliente, y unas 40 comprobaciones de acceso (más los valores por defecto de Payload) tratan a cualquier usuario con sesión como administrador. Un solo olvido dejaría a un cliente editar productos. Con Better Auth, `req.user` de Payload solo puede ser un administrador |
| D-2 | Better Auth usa el mismo Postgres (tablas `auth_user`, `auth_session`, `auth_account`, `auth_verification`), creadas por una migración de Payload | Datos en nuestra base de datos; una sola forma de migrar |
| D-3 | Cookie propia de Better Auth, `HttpOnly`, `SameSite=Lax`, `Secure` en https, 30 días. Distinta de la del panel | CA-9. Un administrador puede tener las dos sesiones a la vez. CA-6 y CA-7 por construcción: la sesión de cliente no existe para Payload y no hay registro web de administradores |
| D-4 | Verificación y recuperación: Better Auth genera el enlace y la tienda lo pone en la cola de F-006 con su plantilla e idioma | Reintentos, captura fuera de producción y el mismo aspecto que el resto de emails |
| D-5 | Recuperación: token de un solo uso que caduca en 1 hora (CA-3). La respuesta es siempre la misma, exista o no la cuenta | No revela qué emails están registrados |
| D-6 | Registro de un email que ya existe: misma respuesta que un registro nuevo, y a ese email le llega un aviso «ya tienes cuenta» | Caso límite: no revelar la existencia de la cuenta |
| D-7 | 5 fallos en 15 minutos por IP y por cuenta, en la tabla `auth_attempts`, con la clave guardada como HMAC (de la IP o del email). Además, el límite de peticiones de Better Auth | CA-5 sin guardar IPs ni emails en claro |
| D-8 | Contraseña: solo no vacía (CA-4): `minPasswordLength: 1`. Hash con scrypt (Better Auth) | Decisión de negocio |
| D-9 | El carrito de la cuenta se guarda en `customers.cart` (mismo JSON que la cookie). Al entrar se fusiona y ambos quedan iguales; mientras hay sesión, cada cambio del carrito se guarda también en la cuenta | Nota de F-030 |
| D-10 | Fase 2: Google y Apple con los proveedores de Better Auth, solo si sus variables de entorno existen. Si el email coincide con una cuenta verificada, se vinculan (CA-8, `accountLinking`). E2E con un proveedor OIDC simulado. Google para administradores: Payload, con su propia estrategia | Las credenciales las crea el responsable (nueva tarea N) |

## Modelo de datos
| Tabla | Campos |
|---|---|
| `auth_user`, `auth_session`, `auth_account`, `auth_verification` | Las de Better Auth; `auth_user` añade `locale` y `cart` (JSON) |
| `auth_attempts` | `key` (HMAC de IP o email), `at` |

`emails.template` gana `account-verify`, `account-reset` y `account-exists`. Una migración que solo añade. Se ve en el panel como colección de solo lectura «Clientes» (F-034 la amplía).

## Rutas, acciones y contratos
| Ruta (es / en / de) | Qué hace |
|---|---|
| `/cuenta` · `/account` · `/konto` | Sin sesión: entrar. Con sesión: datos básicos y cerrar sesión (F-034 completa la cuenta) |
| `/cuenta/registro` · `/account/register` · `/konto/registrieren` | Crear cuenta |
| `/cuenta/verificar?token=` · `/account/verify` · `/konto/bestaetigen` | Verificar; enlace caducado o usado → mensaje y botón de reenviar |
| `/cuenta/recuperar` · `/account/forgot` · `/konto/passwort-vergessen` | Pedir el enlace |
| `/cuenta/nueva-contrasena?token=` · `/account/reset` · `/konto/neues-passwort` | Nueva contraseña |

Server Actions: `signIn`, `signUp`, `signOut`, `requestReset`, `resetPassword`, `resendVerification`. Todas devuelven estados (`idle`, `invalid`, `limited`, `sent`, `done`) y nunca el motivo exacto de un fallo de login.

## Lógica de dominio (`src/domain/auth/`)
Validación de formularios (email, contraseña no vacía), decisión de límite de intentos, roles (`isAdmin`, `isCustomer`) y destino tras entrar (solo rutas internas: evita redirecciones abiertas).

## Componentes de interfaz
Formularios con los mismos `TextField`, `FieldShell` y `Button` del contacto (F-052): errores enlazados al campo y anunciados, foco al primer error, `autocomplete` correcto (`email`, `current-password`, `new-password`). Una isla por formulario. Enlace «Mi cuenta» de la cabecera sin cambios.

## Dependencias nuevas
`better-auth` (ADR-04), última versión con al menos 14 días.

## Comprobación de la constitución
- I: páginas de cuenta fuera del índice y sin JS extra fuera de los formularios.
- II: WCAG AA en formularios (CA-10), axe en E2E.
- III: textos en es, en y de; rutas traducidas.
- VI: contraseñas con hash, cookies seguras, límites de intentos, sin revelar cuentas, IP solo como HMAC.
- VI: la sesión de cliente nunca llega a `req.user` de Payload (D-1).

## Pruebas
- Unitarias: `src/domain/auth` al 100 %.
- Integración: registro → token → verificación; recuperación de un solo uso y caducada; bloqueo por cuenta e IP; fusión de carritos al entrar; un cliente no pasa `access.admin`.
- E2E: registro con email, verificación (email capturado), entrar, salir, recuperar, `/admin` bloqueado para un cliente, carrito de invitado fusionado, axe en todas las pantallas.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Las rutas de Better Auth (`/api/auth/*`) quedan públicas | Solo las que usa la tienda, con su límite de peticiones y el de D-7; prueba de integración |
| Una dependencia nueva en un área sensible | Versión fijada, sin plugins de terceros; F-070 la revisa |
| Dos sistemas de sesión | Separados a propósito (D-1); una prueba E2E comprueba que un cliente no abre `/admin` ni la API del panel |

## Notas de implementación (fase 1, 2026-12-16)
- **Fase 1 (esta PR):** email y contraseña (CA-1 parcial, CA-2 a CA-7, CA-9, CA-10). **Fase 2:** Google y Apple (CA-1, CA-8), cuando el cliente dé las credenciales OAuth.
- **Sin rutas públicas `/api/auth/*`:** la tienda llama a Better Auth desde Server Actions (`auth.api.*`). Desaparece el riesgo de la tabla de riesgos; la fase 2 añadirá solo la ruta de vuelta de OAuth.
- **Enlaces de los emails:** Better Auth crea el secreto; la tienda construye el enlace a su propia página (`/cuenta/verificar`, `/cuenta/nueva-contrasena`) y la persona confirma con un botón, para que un antivirus de correo que abre enlaces no los gaste.
- **E2E y emails:** los enlaces van marcados como sensibles y no se guardan al capturar el email, así que el E2E no puede leerlos. Las pruebas de integración siguen los enlaces contra la base de datos (verificación, un solo uso, caducidad); el E2E entra con un cliente de prueba verificado que crea el seed (solo CI y previews, con la contraseña del admin de prueba).
- **Sin colección «Clientes» en el panel** todavía: llega con F-034 (cuenta del cliente).
- **Cerrar sesión:** botón en «Mi cuenta» (CA-9); el enlace de la cabecera sigue igual.
- Las sesiones no guardan IP ni navegador (constitución VI).

## Cambio del registro (21-12-2026, F-070 H-11 y H-12, decidido por el responsable)
- **D-10. La contraseña se elige desde el enlace.** El registro (`signUp`) solo pide nombre y email y guarda una petición pendiente en `auth_verification` (`sign-up:<token>`, 24 horas), sin crear la cuenta. El enlace lleva a `/account/verify`, donde la persona elige la contraseña: `createAccount` comprueba la contraseña antes de gastar el enlace (así puede corregirla con el mismo enlace), consume el enlace una sola vez (`consumeVerificationValue`, seguro ante dos clics a la vez), crea la cuenta ya verificada y abre la sesión. Una cuenta sin verificar que hubiera en la dirección (de antes del cambio o creada por otra vía) se borra: quien la creó nunca demostró tener el email. Con una dirección ya verificada solo se envía el aviso «ya tienes una cuenta» (D-6 sigue igual). El endpoint de registro de Better Auth no está expuesto (no hay manejador `/api/auth`), y `sendOnSignUp` queda apagado.
- **D-11. 12 caracteres en toda contraseña nueva.** Lo comprueban los formularios de la tienda (con el mensaje «Usa al menos 12 caracteres») y, por si acaso, `minPasswordLength` de Better Auth. Entrar con una contraseña anterior más corta sigue funcionando. El seed crea la clienta de prueba con el adaptador de Better Auth, sin esa regla.
