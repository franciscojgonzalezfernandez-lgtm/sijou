# F-007 — Plan técnico

Estado: Aprobado por delegación (16-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. ADR-04 dejaba la elección entre Payload y Better Auth a una prueba de concepto; la decisión y su porqué están en D-1.

## Resumen técnico
1. Nueva colección de autenticación **`customers`** («Clientes») en Payload, separada de `users` (administradores).
2. Pantallas propias en la tienda: entrar, crear cuenta, verificar email, recuperar y cambiar la contraseña, cerrar sesión. Server Actions con mejora progresiva: funcionan sin JavaScript.
3. Los emails de verificación y recuperación salen por la cola de F-006, en el idioma de la persona.
4. Límites de intentos por cuenta (Payload) y por IP (tabla propia).
5. Al entrar, el carrito de invitado se fusiona con el de la cuenta (`mergeCarts`, F-030).
6. **Fase 2**, bloqueada por credenciales: Google y Apple para clientes, y Google para administradores.

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | **Auth de Payload** para clientes, no Better Auth | Payload ya trae verificación de email, tokens de recuperación con caducidad, bloqueo por cuenta, contraseñas con hash y cookie `HttpOnly`. Los datos siguen en nuestra base de datos (lo que pedía ADR-04) y no se añade una dependencia ni un segundo sistema de sesiones junto al del panel. El login social se añade como estrategia de Payload |
| D-2 | Clientes y administradores en colecciones distintas. `customers` no tiene acceso al panel (`access.admin: false`) | CA-6 por construcción: una sesión de cliente nunca abre `/admin`. CA-7: no hay registro web para `users` |
| D-3 | Una sola cookie de sesión (la de Payload), `HttpOnly`, `SameSite=Lax`, `Secure` en https, 30 días | CA-9. Entrar como cliente cierra la sesión de administrador en ese navegador, y al revés |
| D-4 | Verificación: la cuenta se crea sin enviar el email de Payload; la tienda pone en la cola su propio email con el enlace | Plantilla y idioma propios (F-006) y reintentos |
| D-5 | Recuperación: token de un solo uso que caduca en 1 hora (CA-3). La respuesta es siempre la misma, exista o no la cuenta | No revela qué emails están registrados |
| D-6 | Registro de un email que ya existe: misma respuesta que un registro nuevo, y a ese email le llega un aviso «ya tienes cuenta» | Caso límite: no revelar la existencia de la cuenta |
| D-7 | Bloqueo por cuenta: 5 fallos → 15 minutos (`maxLoginAttempts`, `lockTime`). Por IP: 5 fallos en 15 minutos en la tabla `auth_attempts`, con la IP guardada como HMAC | CA-5 sin guardar IPs en claro |
| D-8 | Contraseña: solo no vacía (CA-4). Payload exige por defecto una longitud mínima: se ajusta con su `validate` | Decisión de negocio |
| D-9 | El carrito de la cuenta se guarda en `customers.cart` (mismo JSON que la cookie). Al entrar se fusiona y ambos quedan iguales; mientras hay sesión, cada cambio del carrito se guarda también en la cuenta | Nota de F-030 |
| D-10 | Fase 2: Google y Apple con OAuth 2 / OIDC (PKCE), solo si sus variables de entorno existen. Si el email coincide con una cuenta verificada, se vinculan (CA-8). E2E con un proveedor OIDC simulado | Las credenciales las crea el responsable (nueva tarea N) |

## Modelo de datos
| Tabla | Campos |
|---|---|
| `customers` (auth) | `email`, hash, `_verified`, tokens, bloqueo; `name`, `locale`, `cart` (JSON), `providers[]` (fase 2) |
| `auth_attempts` | `key` (HMAC de IP o email), `at` |

`emails.template` gana `account-verify`, `account-reset` y `account-exists`. Una migración que solo añade.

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
Ninguna en la fase 1.

## Comprobación de la constitución
- I: páginas de cuenta fuera del índice y sin JS extra fuera de los formularios.
- II: WCAG AA en formularios (CA-10), axe en E2E.
- III: textos en es, en y de; rutas traducidas.
- VI: contraseñas con hash, cookies seguras, límites de intentos, sin revelar cuentas, IP solo como HMAC.
- VII: sin segundo sistema de auth (D-1).

## Pruebas
- Unitarias: `src/domain/auth` al 100 %.
- Integración: registro → token → verificación; recuperación de un solo uso y caducada; bloqueo por cuenta e IP; fusión de carritos al entrar; un cliente no pasa `access.admin`.
- E2E: registro con email, verificación (email capturado), entrar, salir, recuperar, `/admin` bloqueado para un cliente, carrito de invitado fusionado, axe en todas las pantallas.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| La cookie única hace que un administrador que entra como cliente salga del panel | Documentado (D-3); los administradores usan su propia cuenta de cliente en otro navegador |
| Las rutas REST de Payload para `customers` (`/api/customers/login`…) quedan expuestas | Se desactivan las que no usa la tienda y las demás pasan por el mismo límite de intentos |
| ADR-04 decía Better Auth | Se actualiza ADR-04 con esta prueba de concepto |
