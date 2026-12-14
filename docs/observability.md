# Observabilidad (F-005)

Cómo se activa y se comprueba lo que entrega [F-005](../specs/F-005-observabilidad/spec.md): errores en Sentry, alertas por email, y Vercel Web Analytics y Speed Insights. Sin estas variables la tienda funciona igual: cada pieza queda apagada.

## 1. Sentry (errores y alertas)

### Cuenta (N-10)
La cuenta es **del técnico**, no de la clienta (cambio del 06-12-2026, plan D-2): la clienta no es técnica y no va a mirar Sentry. El plan gratuito admite un solo usuario, que es el técnico.

1. El técnico usa su organización de **sentry.io** con la región de datos **UE** (comprobada el 14-12-2026 en Settings → General → Data Storage Region). La región no se puede cambiar después.
2. Plan **Developer** (gratis): 5.000 errores al mes, 1 usuario, 30 días de retención y alertas por email.
3. La tienda tiene su propio proyecto **Next.js**, `sijou`, separado de cualquier otro proyecto del técnico (el asistente de instalación se salta: el código ya está).

### Cuota del plan gratuito
La configuración ya está pensada para no gastar la cuota (plan D-6):
- **Solo errores:** `tracesSampleRate: 0`, sin Replay, sin profiling, sin sesiones ni feedback. Solo cuentan los errores.
- **Navegador:** como mucho 5 eventos por carga de página (`MAX_BROWSER_EVENTS`), y nada de extensiones del navegador.
- **Solo producción:** las variables de Sentry van solo en **Production**, no en Preview. Así los despliegues de prueba no gastan cuota.
- En Sentry, **Settings → Projects → sijou → Inbound Filters**: los filtros de extensiones del navegador, navegadores antiguos y rastreadores web vienen activados en el proyecto.
- **Spike Protection** (Settings → Projects → sijou → General) viene activada: si un fallo se repite en bucle, Sentry corta antes de agotar el mes.

La cuota es de **toda la organización**: si el técnico tiene otros proyectos en ella, también la gastan.

Si un mes se llega a los 5.000 errores, Sentry deja de aceptar eventos hasta el mes siguiente; la tienda sigue funcionando igual.

### Variables en Vercel (proyecto `sijou`, equipo de la clienta)
Las pone el técnico en **Settings → Environment Variables**, solo en **Production**:

| Variable | Entornos | Valor |
|---|---|---|
| `SENTRY_DSN` | Production | El DSN del proyecto (Settings → Projects → sijou → Client Keys (DSN)). Termina en `ingest.de.sentry.io/…`. Lo usan el servidor y el navegador (el layout se lo pasa al navegador); no hace falta `NEXT_PUBLIC_SENTRY_DSN`. |
| `SENTRY_ORG` | Production | El slug de la organización (aparece en la URL: `https://<slug>.sentry.io`). |
| `SENTRY_PROJECT` | Production | `sijou`. |
| `SENTRY_AUTH_TOKEN` | Production, marcada como **Sensitive** | **Secreto.** Un token de organización (Settings → Developer Settings → **Organization Tokens** → Create New Token). Ya lleva el permiso para subir source maps y la URL de la región UE, así que no hace falta `SENTRY_URL`. Lo pone el técnico en el panel de Vercel; nunca va en el repositorio ni en un chat. |

Después hay que **volver a desplegar producción** (Deployments → último de producción → Redeploy, sin caché de build).

Con `SENTRY_AUTH_TOKEN`, cada build sube los source maps y los borra del despliegue (plan D-7). Sin él, el build avisa y sigue, y las trazas salen minificadas.

### Reglas de alerta (CA-3, plan D-3)
Las alertas llegan por email al técnico, el único usuario del plan gratuito. Están creadas desde el 14-12-2026 en **Monitors → Alerts**, para el proyecto `sijou` y todos los entornos (solo producción envía eventos).

**Regla 1 · «Sijôu · alertas (webhooks y emails)»** (CA-3):
- **When:** «A new issue is created» o «An event or issue activity is captured».
- **If:** «The event's `alert` tag is set» (cualquier valor: `stripe-webhook`, `email-failed`).
- **Then:** «Notify Member» → el técnico.
- **Action Throttle:** 10 minutos.

**Regla 2 · «Sijôu · errores nuevos»:**
- **When:** «A new issue is created», «An issue escalates» o «A resolved issue regresses».
- **If:** cualquier evento.
- **Then:** «Notify Member» → el técnico.
- **Action Throttle:** «Get notified on every trigger» (una incidencia repetida no vuelve a avisar salvo que escale o reaparezca).

El código envía las alertas de la regla 1 con `reportAlert(kind, message)` (`src/lib/observability.ts`). F-033 la llama cuando falla un webhook de Stripe, y F-006 cuando un email se marca como fallido tras agotar sus reintentos.

### Comprobación tras el despliegue
1. **Build:** en el log del despliegue de producción en Vercel aparece la subida de source maps a Sentry (sin el aviso de «no auth token»). En Sentry, **Settings → Projects → sijou → Source Maps** muestra un paquete de artefactos con la versión (commit) del despliegue.
2. **Un error de prueba con el código de la tienda:** abrir la tienda en producción con el ancho de un móvil y ejecutar en la consola `HTMLDialogElement.prototype.showModal = () => { throw new Error("Sentry test") }`. Después, pulsar **Menu** (solo se rompe en esa pestaña, hasta recargar). En menos de un minuto llega el email de la regla 2, con `environment: production`, la versión (commit) y la etiqueta `route`.
3. **Trazas legibles:** la traza de ese error muestra el archivo y la línea originales (`src/components/shell/mobile-menu.tsx`), no `chunks/…js` minificado.
4. Ningún evento lleva emails, teléfonos, direcciones ni tokens: aparecen como `[email]`, `[phone]`, `[redacted]` o `[token]`.
5. Las rutas de prueba **no existen** en producción (404): `/api/test/observability` y `/en/catalog/client-error`.
6. La regla 1 se prueba con **«Send Test Notification»** en la propia regla.

**Comprobado el 14-12-2026** (puntos 1, 2, 3 y 5): source maps subidos, error recibido en la región UE con la traza original, y email recibido.

Dos cosas que se ven y son normales:
- La incidencia «F-020: test error from /catalog/error» la provocan las pruebas automáticas tras cada despliegue, que abren la página de error de prueba. No hay que marcarla como resuelta: volvería a avisar en el siguiente despliegue. Mejor **Archive**.
- El build en Vercel lista una ruta `/sentry-tunnel`. La genera sola la librería de Sentry; nuestro código no la usa (plan D-6: los errores van directos a `ingest.de.sentry.io`).

## 2. Vercel Web Analytics y Speed Insights (CA-4)

1. En el proyecto de Vercel, pestaña **Analytics → Enable** y pestaña **Speed Insights → Enable**. Speed Insights puede tener coste en el plan Pro según el uso: lo decide la clienta.
2. Después, en **Settings → Environment Variables**, solo en **Production**:
   - `VERCEL_WEB_ANALYTICS=on`
   - `VERCEL_SPEED_INSIGHTS=on` (solo si se activó)
3. Volver a desplegar producción.

El orden importa: si la variable se pone antes de activar la herramienta, su script responde 404 y Lighthouse resta puntos en Buenas prácticas («errores en la consola»).

Ninguno de los dos pone cookies, así que no hace falta banner de cookies por ellos. La política de privacidad (F-053) los nombra como encargados del tratamiento, junto con Sentry.

## 3. Pruebas en local y en CI

El CI arranca un Sentry falso (`e2e/fake-sentry.ts`) y compila con `SENTRY_DSN` apuntando a él y `OBSERVABILITY_TEST=on`. Así las pruebas leen lo que los SDK envían de verdad (plan D-4). En local:

```bash
SENTRY_DSN=http://public@127.0.0.1:3199/1 OBSERVABILITY_TEST=on pnpm test:e2e e2e/observability.spec.ts
```

`OBSERVABILITY_TEST` no se pone nunca en Vercel. Aunque se pusiera, en producción no tiene efecto.
