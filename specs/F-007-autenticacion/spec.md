# F-007 — Autenticación

| Campo | Valor |
|---|---|
| Estado | Aprobada (23-11-2026) |
| Prioridad | P0 |
| Requisitos PRD | RF-CLI-02, RF-CLI-05, RF-ADM-01; ADR-04 |
| Depende de | F-002, F-006 |

## Contexto
Los clientes crean cuenta con Google, Apple o email. Los dos administradores entran al panel con Google o con email y contraseña.

## Historias de usuario
- **HU-1** Como cliente, quiero registrarme con Google o Apple en un clic.
- **HU-2** Como cliente, quiero registrarme con email y contraseña y verificar mi email.
- **HU-3** Como cliente, quiero recuperar mi contraseña si la olvido.
- **HU-4** Como administrador, quiero entrar al panel con mi cuenta. Nadie más debe poder hacerlo.

## Criterios de aceptación
- **CA-1** Registro e inicio de sesión con Google, Apple y email + contraseña.
- **CA-2** El registro pide el nombre (opcional) y el email, y envía un enlace (F-006) en el idioma activo. La cuenta se crea, ya verificada, cuando la persona abre el enlace y elige ahí su contraseña. Un registro sin confirmar no deja ninguna cuenta. *(Cambiado el 21-12-2026 por decisión del responsable, F-070 H-12: antes se pedía la contraseña al registrarse, y cualquiera podía registrar una dirección ajena con su contraseña y esperar a que la dueña confirmase el email.)*
- **CA-3** La recuperación de contraseña envía un enlace de un solo uso que caduca en 1 hora.
- **CA-4** Una contraseña nueva (al crear la cuenta o al cambiarla) tiene al menos 12 caracteres, sin más reglas de complejidad. Una contraseña anterior más corta sigue sirviendo para entrar. Se guarda con hash. *(Cambiado el 21-12-2026 por decisión del responsable, F-070 H-11, ASVS 2.1.1: antes bastaba con que no estuviera vacía.)* Comprar sigue sin necesitar cuenta ni verificar el email.
- **CA-5** Después de 5 intentos fallidos en 15 minutos, se limitan los intentos por IP y por cuenta.
- **CA-6** Hay dos roles: `customer` y `admin`. Solo `admin` puede entrar en `/admin` y en las acciones del panel. Esto se comprueba en el servidor.
- **CA-7** Los administradores no se pueden registrar desde la web. Se crean con un script o desde el panel.
- **CA-8** Si el email de Google o Apple coincide con una cuenta de email ya verificada, las cuentas se vinculan.
- **CA-9** La sesión se guarda en una cookie `HttpOnly`, `Secure` y `SameSite=Lax`, y se puede cerrar desde cualquier página.
- **CA-10** Todas las pantallas de autenticación están en es, en y de, y cumplen WCAG AA (errores anunciados, autocompletado correcto).

## Estrategia de pruebas
- Unitarias: comprobación de permisos por rol.
- E2E: registro con email, verificación (enlace capturado), login, logout, recuperación de contraseña, y bloqueo de `/admin` para un `customer`. El login social se prueba con un proveedor simulado.

## Casos límite y errores
- Si un enlace de verificación caducado o ya usado se vuelve a abrir, se muestra un mensaje y la opción de reenviarlo.
- Si se registra un email que ya existe, el mensaje no revela si la cuenta existe.

## Notas de otras features
- **F-030 (plan D-2):** el carrito de invitado vive en la cookie `cart`. F-007 guarda el carrito en la cuenta y, al iniciar sesión, lo fusiona con el de la cookie con `mergeCarts` (`src/domain/cart/cart.ts`, ya probada): suma las cantidades y conserva el país y el packaging de la cuenta. Su E2E prueba «añadir como invitado → iniciar sesión → se fusiona» (F-030 CA-1).

## Fuera de alcance
- 2FA (decisión del negocio).

## Dudas
- Ninguna.
