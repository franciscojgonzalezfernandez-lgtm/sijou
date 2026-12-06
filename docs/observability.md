# Observabilidad (F-005)

Cómo se activa y se comprueba lo que entrega [F-005](../specs/F-005-observabilidad/spec.md): errores en Sentry, alertas por email, y Vercel Web Analytics y Speed Insights. Sin estas variables la tienda funciona igual: cada pieza queda apagada.

## 1. Sentry (errores y alertas)

### Cuenta (N-10)
1. La clienta crea una organización en **sentry.io** eligiendo la región de datos **UE (Frankfurt)**. La región no se puede cambiar después.
2. Plan **Developer** (gratis: 5.000 errores al mes y alertas por email).
3. Invita al técnico como miembro.
4. Crea un proyecto de tipo **Next.js** llamado `sijou`.

### Variables en Vercel (proyecto `sijou`)
| Variable | Entornos | Valor |
|---|---|---|
| `SENTRY_DSN` | Production, Preview | El DSN del proyecto (Settings → Client Keys). Termina en `ingest.de.sentry.io/…`. |
| `SENTRY_ORG` | Production, Preview | El slug de la organización. |
| `SENTRY_PROJECT` | Production, Preview | `sijou`. |
| `SENTRY_AUTH_TOKEN` | Production, Preview | **Secreto.** Un token de organización con permiso para subir source maps (Settings → Auth Tokens). Lo pone una persona en el panel de Vercel; nunca va en el repositorio ni en un chat. |

Con `SENTRY_AUTH_TOKEN`, cada build sube los source maps y los borra del despliegue (plan D-7). Sin él, el build avisa y sigue, y las trazas salen minificadas.

### Regla de alerta (CA-3, plan D-3)
En Sentry: **Alerts → Create Alert → Issues**:
- **When:** «A new issue is created» y «The issue changes state from resolved to unresolved» y «The issue is seen more than 0 times in 1 minute».
- **If:** «The event's tags match `alert` is set» (cualquier valor: `stripe-webhook`, `email-failed`).
- **Then:** «Send a notification to» los miembros elegidos (el técnico y, si quiere, la clienta).
- **Action interval:** 10 minutos.
- Nombre: «Sijôu · alertas (webhooks y emails)».

El código envía estas alertas con `reportAlert(kind, message)` (`src/lib/observability.ts`). F-033 la llama cuando falla un webhook de Stripe, y F-006 cuando un email se marca como fallido tras agotar sus reintentos.

### Comprobación tras el despliegue
1. En Sentry, **Issues**: un error real de producción (o el que se provoque a propósito) llega con `environment: production`, la versión (commit) y la etiqueta `route`, y su traza se lee con el código original.
2. Ningún evento lleva emails, teléfonos, direcciones ni tokens: aparecen como `[email]`, `[phone]`, `[redacted]` o `[token]`.
3. Las rutas de prueba **no existen** en producción (404): `/api/test/observability` y `/en/catalog/client-error`.
4. La regla de alerta se prueba con **«Send Test Notification»** en la propia regla.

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
