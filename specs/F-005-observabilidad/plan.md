# F-005 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (14-12-2026) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026) |
| Rama | `feat/F-005-observabilidad` |

## Resumen técnico
Tres piezas, todas apagadas si falta su configuración, para que local, CI y los forks funcionen igual que hoy:

1. **Errores del servidor → Sentry** (`@sentry/nextjs`, región UE). `instrumentation.ts` inicia el SDK de Node y exporta `onRequestError = Sentry.captureRequestError`. Next llama a ese gancho con cada error de una página, una Server Action, un Route Handler o el proxy, y con la ruta (`routePath`), así que no hay que envolver nada a mano. Los errores que se capturan a mano (alertas de CA-3, fallos que no rompen la página) pasan por un único módulo, `src/lib/observability.ts`.
2. **Errores del navegador → Sentry, con carga diferida (D-1).** Una isla de unos 0,5 kB (`ErrorReporter`) escucha `error` y `unhandledrejection` y recibe los errores de `error.tsx` y `global-error.tsx`. Solo cuando ocurre el primer error descarga el SDK del navegador (un chunk aparte, sin coste en la carga inicial) y se lo pasa. Ninguna página sin errores descarga Sentry (CA-5).
3. **Vercel Web Analytics y Speed Insights** (`@vercel/analytics`, `@vercel/speed-insights`) en el layout de la tienda, **solo si `VERCEL_ENV === "production"`** (CA-4). Ninguno de los dos pone cookies.

Todo evento pasa antes por **`scrubEvent`**, una función pura (`src/domain/observability/scrub.ts`, 100 % de ramas) que borra los datos personales: emails, teléfonos, campos de dirección y nombre, tokens, cookies, cabeceras de autorización y parámetros de la URL (CA-2). Se usa en `beforeSend` en servidor y navegador, y `sendDefaultPii` queda en `false`.

Las **alertas** (CA-3) son eventos de Sentry con la etiqueta `alert` y nivel `fatal`. Una **regla de alerta de Sentry** envía un email por cada uno (D-3). F-005 deja lista la función `reportAlert(kind, context)`. Los webhooks de Stripe (F-033) y la cola de emails (F-006) aún no existen: cuando se hagan, la llaman.

## Modelo de datos
Ninguno. Sin colecciones ni migraciones.

## Configuración (variables de entorno)
Todas opcionales: sin DSN, Sentry no se inicia y la app funciona igual (caso límite de la spec).

| Variable | Dónde | Para qué |
|---|---|---|
| `SENTRY_DSN` | Vercel (Production, Preview) | DSN del proyecto, para el servidor. No es secreto (también va en el navegador), pero vive en el entorno, no en el código. |
| `NEXT_PUBLIC_SENTRY_DSN` | Vercel (Production, Preview) | El mismo DSN, que Next incrusta en el chunk del navegador al compilar. |
| `SENTRY_AUTH_TOKEN` | Vercel (solo build) | **Secreto.** Sube los source maps al compilar (D-7). Lo pone el usuario, nunca se escribe aquí. Sin él, el build avisa y sigue. |
| `SENTRY_ORG`, `SENTRY_PROJECT` | Vercel (build) | Destino de los source maps. |
| `OBSERVABILITY_TEST` | Solo CI y E2E locales | `on` activa las rutas de prueba de D-4. Se ignora si `VERCEL_ENV === "production"`. |

- **Entorno** (CA-1): `VERCEL_ENV` (`production`, `preview`); fuera de Vercel, `development` o `ci`.
- **Versión** (CA-1): `VERCEL_GIT_COMMIT_SHA`; fuera de Vercel, `local`.
- **Ruta** (CA-1): etiqueta `route` con la plantilla (`/[locale]/products/[slug]`), no la URL real, porque la URL puede llevar datos (búsqueda, tokens). En el servidor sale del `routePath` de `onRequestError`. En el navegador sale de un atributo `data-route` que el layout pone en `<body>`.
- `src/env.ts` valida el formato de los DSN si están (`z.url().optional()`), para que un DSN mal pegado falle al compilar y no en silencio.

## Rutas, acciones y contratos

### `instrumentation.ts` (raíz)
- `register()`: si hay `SENTRY_DSN` y el runtime es `nodejs`, `Sentry.init({ dsn, environment, release, sendDefaultPii: false, tracesSampleRate: 0, beforeSend: scrubEvent, beforeSendTransaction: () => null })` (D-6).
- `onRequestError`: `Sentry.captureRequestError`. Los `notFound()` y `redirect()` de Next no son errores y el SDK ya los ignora.

### `src/lib/observability.ts` (solo servidor)
- `captureError(error, { route, extra })`: para un fallo que se maneja pero hay que conocer (p. ej. un email que no se pudo encolar).
- `reportAlert(kind: "stripe-webhook" | "email-failed", context)`: evento `fatal` con las etiquetas `alert=<kind>` y `route`. Llama a `Sentry.flush(2000)` dentro de `after()` de Next, para que el evento salga aunque la función termine. Si Sentry no responde, no lanza nada (caso límite).
- Sin DSN, las dos funciones escriben en `console.error` y vuelven.

### Isla `ErrorReporter` (`src/components/observability/error-reporter.tsx`, `"use client"`)
- En el layout de `[locale]` y en `global-error.tsx`. Se monta solo si hay `NEXT_PUBLIC_SENTRY_DSN`.
- Guarda los errores en una cola, hace `import("./sentry-browser")` una sola vez y los entrega. Errores repetidos: como máximo 5 por página, para no gastar la cuota en un bucle.
- `sentry-browser.ts` (chunk diferido): `Sentry.init` del navegador con `beforeSend: scrubEvent`, sin `browserTracingIntegration`, sin Replay ni feedback, y `denyUrls` para extensiones (`chrome-extension://`, `moz-extension://`).
- `error.tsx` y `global-error.tsx` cambian `console.error(error)` por `reportClientError(error)`.

### Rutas de prueba (D-4), solo con `OBSERVABILITY_TEST=on`
- `GET /api/test/observability/server-error`: lanza un error cuyo mensaje lleva un email y un token falsos (CA-1, CA-2).
- `GET /api/test/observability/alert?kind=stripe-webhook`: llama a `reportAlert` (CA-3).
- `/[locale]/test/client-error`: página que lanza un error en el navegador al pulsar un botón (CA-1, CA-2, navegador).
- Si la variable no es `on`, o si `VERCEL_ENV === "production"`, responden **404** (comprobado con un test unitario de la guarda y con el E2E de producción).

### Layout de la tienda
- `<Analytics />` y `<SpeedInsights />` solo si `VERCEL_ENV === "production"` (CA-4). La decisión se toma en el servidor: en CI, en local y en los previews no se renderizan.
- `<body data-route>` para la etiqueta de ruta del navegador.

### Panel (Payload)
- Los errores del servidor del panel ya llegan por `onRequestError`. El navegador del panel no lleva el reportero: es una herramienta interna con una sola usuaria, y Payload tiene su propio bundle.

## Componentes de interfaz
- **`ErrorReporter`** (isla de cliente): ~0,5 kB comprimido en la carga inicial. El SDK del navegador (~25 kB comprimido, sin tracing ni replay) solo se descarga tras un error. Se mide en el PR con `resource-summary:script:size` antes y después (constitución I y IX).
- **`Analytics` y `SpeedInsights`**: dos componentes de cliente pequeños (~1 kB cada uno) que cargan su script de `/_vercel/…` con `defer`. Solo en producción, así que no cuentan en el Lighthouse de CI. Sí en el Lighthouse de producción (job «Deployment checks»), que mide el antes y el después.
- Ningún texto visible nuevo: la página de prueba de D-4 usa textos de prueba que nunca llegan a producción. Se excluye de la regla de i18n porque no es una página de la tienda (y no existe en producción).

## Dependencias nuevas
| Paquete | Por qué | Peso en la tienda |
|---|---|---|
| `@sentry/nextjs` 11.x | CA-1: servidor (instrumentación de Next 16, `captureRequestError`, subida de source maps) y SDK del navegador en el chunk diferido. Admite Next 16 (peer `^16.0.0-0`). | 0 kB al cargar; ~25 kB solo tras un error (D-1). |
| `@vercel/analytics` 2.x | CA-4, RF-MET-02: visitas y países, sin cookies. | ~1 kB, solo en producción. |
| `@vercel/speed-insights` 2.x | CA-4: Core Web Vitals reales (p75) para vigilar los presupuestos de la constitución I. | ~1 kB, solo en producción. |

`next.config.ts` pasa por `withSentryConfig` (subida de source maps, `widenClientFileUpload`, borrar los `.map` del navegador tras subirlos para que no queden públicos). Sin `tunnelRoute` (D-6).

## Decisiones (aprobadas el 06-12-2026)
- **D-1 (propuesta: SDK del navegador diferido hasta el primer error):** coste 0 en la carga inicial, así que CA-5 se cumple de sobra y el presupuesto de 200 kB queda para la tienda (React y Next ya usan ~180 kB). Se pierde lo que Sentry recoge *antes* de un error (breadcrumbs de clics y navegación) y los errores de la primera milésima antes de hidratar. *Alternativa:* SDK completo en `instrumentation-client.ts` (~25-30 kB más en cada página, con breadcrumbs).
- **D-2 (propuesta: cuenta de Sentry de la clienta, región UE, plan gratuito):** igual que con Vercel (N-03), la cuenta es de la clienta y el técnico entra como invitado. Plan Developer (gratis: 5.000 errores al mes y alertas por email); se cambia de plan si hiciera falta. Organización en **de.sentry.io** (Frankfurt), como pide ADR-12. Nueva tarea no técnica **N-10** en el BACKLOG: crear la cuenta e invitar al técnico. *Alternativa:* cuenta del técnico y traspaso al lanzar (Sentry no traspasa proyectos entre regiones, y los traspasos se olvidan).
  - *Cambio del 06-12-2026:* la cuenta es **del técnico**, no de la clienta: la clienta no es técnica y no va a usar Sentry. Plan Developer (1 usuario: el técnico; 5.000 errores al mes; 30 días de retención), organización en **de.sentry.io**. Las variables de Sentry van solo en Production, para que los despliegues de prueba no gasten cuota. Si algún día la clienta quiere la cuenta, se crea una organización suya en la UE y se cambian las cuatro variables (no hace falta traspasar nada: el histórico de 30 días no importa). N-10 pasa al técnico.
- **D-3 (propuesta: las alertas de CA-3 son reglas de alerta de Sentry):** un evento con la etiqueta `alert` dispara un email a la dirección del responsable técnico (y a la de la clienta si quiere), con un límite de un email cada 10 minutos por tipo. No hace falta F-006 (Resend) para avisar, y si los emails de la tienda fallan, el aviso llega igual. La regla se crea a mano en Sentry (documentada en `docs/observability.md`) y se comprueba una vez en producción con la ruta de prueba. *Alternativa:* emails propios con Resend (depende de F-006 y del dominio N-01, y no avisaría justo cuando fallan los emails).
- **D-4 (propuesta: transporte de prueba = un Sentry falso local):** los E2E arrancan, junto al servidor de Playwright, un servidor HTTP mínimo (`e2e/fake-sentry.ts`) que acepta envelopes en `/api/<project>/envelope/` y los guarda en memoria. El build de E2E usa un DSN que apunta a él (`http://public@127.0.0.1:<puerto>/1`). Así se prueba el camino real (SDK → `beforeSend` → red) del servidor y del navegador. Las rutas de prueba solo existen con `OBSERVABILITY_TEST=on`, y nunca en producción. La spec decía «solo en preview», pero los previews están en pausa hasta el 01-01-2027 (ADR-16): se ejecutan en el CI con build local. *Alternativa:* espiar con `page.route` (solo cubre el navegador).
- **D-5 (propuesta: CA-3 cuenta los fallos según F-006):** F-005 CA-3 dice «un email se reintenta 3 veces sin éxito», pero F-006 CA-3 reintenta hasta 5 veces y luego marca el email como fallido «y se avisa (F-005)». Propuesta: la alerta salta cuando F-006 marca un email como fallido, así el número de reintentos vive solo en F-006. Se corrige la redacción de CA-3: «… o cuando un email se marca como fallido tras agotar sus reintentos (F-006)».
- **D-6 (propuesta: solo errores; sin tracing, replay, profiling ni túnel):** `tracesSampleRate: 0`. Menos peso en el servidor y en el navegador, menos datos personales y nada de cuota gastada en trazas. Speed Insights ya mide el rendimiento real. Sin `tunnelRoute`: el túnel ayudaría con los bloqueadores de anuncios, pero añade una ruta que el servidor tiene que procesar. Se puede añadir después. *Nota para F-070:* la CSP estricta tendrá que permitir `https://*.ingest.de.sentry.io` en `connect-src`.
- **D-7 (propuesta: source maps subidos y retirados):** con `SENTRY_AUTH_TOKEN` en Vercel, el build sube los mapas y borra los `.map` del navegador del despliegue. Las trazas en Sentry se leen con el código original y los mapas no quedan públicos (el repo ya es público, pero así no se publica el bundle desminificado de cada despliegue). Sin token, el build avisa y sigue, y las trazas salen minificadas.
- **D-8 (propuesta: CA-5 con los umbrales actuales):** CA-5 dice «no baja Lighthouse de 90». Desde el 30-11-2026 la constitución pide Rendimiento ≥ 85 y el resto ≥ 90. Se corrige la redacción: «no baja Lighthouse de sus umbrales (Rendimiento ≥ 85, resto ≥ 90) ni añade JavaScript a la carga inicial salvo la isla del reportero».

## Comprobación de la constitución
- [x] **I. Lighthouse:** +~0,5 kB en la carga inicial (D-1). Analytics y Speed Insights solo en producción, con `defer`. Se mide `resource-summary:script:size` antes y después en el Lighthouse de CI, y en producción tras el merge. Riesgo: si Analytics o Speed Insights no están activados en el panel de Vercel, su script da 404 y Lighthouse resta en Buenas prácticas («errores en la consola»). Se activan antes del merge (tarea T-9).
- [x] **II. Accesibilidad:** sin interfaz nueva en la tienda. La página de prueba pasa axe como todas.
- [x] **III. SEO e i18n:** sin URL pública nueva (las de prueba dan 404 en producción y llevan `noindex`). Sin textos visibles nuevos en la tienda.
- [x] **IV. Integridad del dominio:** no toca stock ni dinero. `reportAlert` solo informa: nunca cambia el resultado de un webhook ni de un envío.
- [x] **V. Pruebas:** unitarias de `scrubEvent` al 100 % de ramas y de la guarda de las rutas de prueba. E2E con el Sentry falso de D-4 para CA-1, CA-2, CA-3 y CA-4, en móvil y escritorio.
- [x] **VI. Seguridad y privacidad:** `sendDefaultPii: false` más `scrubEvent` antes de enviar. Región UE. `SENTRY_AUTH_TOKEN` solo en Vercel. Sin cookies de analítica, así que no hace falta banner (F-053). Sentry y Vercel se anotan como encargados del tratamiento para la política de privacidad (F-053).
- [x] **VII. Simplicidad:** sin capa propia de logs ni de métricas. Un módulo de servidor, una isla y la configuración de los SDK. Las alertas las envía Sentry.
- [x] **IX. Servidor primero:** una isla de ~0,5 kB justificada (escuchar errores del navegador no se puede hacer en el servidor). El resto es servidor.

## Pruebas
- **Unitarias** (`src/domain/observability/scrub.test.ts`, 100 % de ramas). `scrubEvent`:
  - emails en el mensaje, en la excepción, en `extra` y en breadcrumbs → `[email]`;
  - teléfonos (`+41 79 …`) → `[phone]`;
  - claves de dirección y nombre (`address`, `street`, `postalCode`, `city`, `phone`, `name`, `firstName`…) a cualquier profundidad → `[redacted]`;
  - tokens: `Bearer …`, `sk_live_…`, `sk_test_…`, `whsec_…`, `rk_…`, JWT y la cookie `payload-token` → `[token]`;
  - `request.cookies`, las cabeceras `cookie` y `authorization`, y la query string de `request.url` → fuera;
  - un evento sin nada que borrar queda igual; objetos circulares y profundidad máxima sin romperse (CA-2).
  - Además: la guarda de las rutas de prueba (`OBSERVABILITY_TEST` y producción) y `environment`/`release` según las variables (CA-1).
- **E2E** (`e2e/observability.spec.ts`, móvil y escritorio, axe en la página de prueba, Sentry falso de D-4):
  - **CA-1, CA-2 (servidor):** pedir la ruta de error → el Sentry falso recibe un evento con `environment`, `release`, `route=/api/test/observability/server-error`, sin el email ni el token del mensaje.
  - **CA-1, CA-2 (navegador):** pulsar el botón de la página de prueba → se descarga el chunk diferido y llega un evento con `route=/[locale]/test/client-error` y sin datos personales.
  - **CA-5:** en una página normal sin errores, ninguna petición descarga el SDK de Sentry (`page.on("request")`).
  - **CA-3:** llamar a la ruta de alerta → evento `fatal` con `alert=stripe-webhook`.
  - **CA-4 (CI):** sin `VERCEL_ENV=production`, la página no carga `/_vercel/insights` ni `/_vercel/speed-insights`.
  - **Caso límite:** con el Sentry falso apagado (o respondiendo 500), la ruta de error devuelve su página de error normal y la siguiente página carga bien.
- **E2E de producción** (`Deployment checks`, `BASE_URL` = producción):
  - **CA-4:** la portada carga los scripts de Analytics y Speed Insights, y `context.cookies()` no tiene cookies nuevas.
  - Las rutas de prueba dan 404.
- **Manual, una vez tras el despliegue (anotado en la spec al verificar):** un error real llega a Sentry con su traza legible (D-7), y la regla de alerta envía el email (D-3).

## Tareas
1. Añadir N-10 al BACKLOG y pedir la cuenta de Sentry (D-2). En paralelo, todo lo que sigue se hace con el Sentry falso.
2. `scrubEvent` y sus unitarias (CA-2).
3. Dependencias, `instrumentation.ts`, `withSentryConfig`, variables en `src/env.ts` y `.env.example` (CA-1).
4. `src/lib/observability.ts` (`captureError`, `reportAlert`) (CA-3).
5. `ErrorReporter`, chunk diferido, `error.tsx` y `global-error.tsx`, `data-route` (CA-1, CA-5).
6. `Analytics` y `SpeedInsights` en el layout, solo en producción (CA-4).
7. Sentry falso, rutas de prueba y `e2e/observability.spec.ts`. CI: `OBSERVABILITY_TEST=on` y el DSN falso en el build de E2E (CA-1…CA-5).
8. `docs/observability.md`: cómo crear la regla de alerta, qué variables poner en Vercel y cómo comprobarlo (D-3, D-7).
9. Antes del merge: activar Web Analytics y Speed Insights en el proyecto de Vercel (la clienta, o el técnico con su OK, por el posible coste de Speed Insights en Pro) y poner las variables de Sentry (el usuario).
10. Tras el despliegue: comprobación manual y estado «Hecha».

## Riesgos y alternativas
- **Sentry y Next 16 con `cacheComponents` y Turbopack:** `@sentry/nextjs` 11 admite Next 16, pero su instrumentación de servidor (OpenTelemetry) podría chocar con `"use cache"` o con Payload. Mitigación: la tarea 3 se valida primero con el build y los E2E completos. Si hay problemas, se pasa a `skipOpenTelemetrySetup: true` (sin tracing, D-6, no se necesita).
- **Arranque en frío de las funciones:** el SDK de Node añade algo de tiempo de inicio. Se mide el TTFB de la portada antes y después en el Lighthouse de producción. Si sube de forma apreciable, se carga solo `@sentry/node` con lo mínimo.
- **Cuota del plan gratuito (5.000 errores al mes):** un bucle de errores en el navegador podría agotarla. Mitigación: máximo 5 eventos por página, `denyUrls` de extensiones y la limitación de Sentry por DSN. La cuota agotada no rompe la tienda: Sentry deja de aceptar eventos.
- **Speed Insights en Pro tiene coste por uso:** lo decide la clienta al activarlo (tarea 9). Si no lo quiere, solo se monta `Analytics` (CA-4 sigue cumplido con Web Analytics) y se anota.
- **Bloqueadores de anuncios:** algunos bloquean `ingest.sentry.io` y `/_vercel/insights`. Se pierden datos de esos visitantes, pero la tienda no se rompe. El túnel (D-6) es la alternativa si llega a importar.
- **Datos personales que no reconozca `scrubEvent`:** la lista de claves y patrones cubre lo que la tienda guarda hoy (cliente, dirección, email, teléfono, tokens de Stripe y Payload). F-007, F-032 y F-034 revisan la lista al añadir campos nuevos (nota en sus specs al planificarlas).

## Notas de la implementación
- **SDK:** `@sentry/nextjs` 11.16 (la versión más reciente con 14 días publicada, por la regla `minimumReleaseAge` de `pnpm-workspace.yaml`). En la v11, `sendDefaultPii` ya no existe: lo sustituye `dataCollection`, que por defecto **recoge** cookies, cabeceras, cuerpos, query strings, datos de usuario, datos de consultas a la base de datos y variables locales. `DATA_COLLECTION` (`src/domain/observability/config.ts`) lo apaga todo salvo cuatro cabeceras inofensivas. `scrubEvent` sigue siendo la segunda barrera.
- **Un solo DSN:** el layout pasa el `SENTRY_DSN` del servidor a la isla `ErrorReporter`, así que no hace falta `NEXT_PUBLIC_SENTRY_DSN`. Como el layout se prerenderiza, el DSN tiene que estar presente **en el build** y en el servidor (en Vercel lo está; en CI se pone en el job).
- **Entorno:** fuera de Vercel es `ci` en CI y `local` en el resto, nunca `production`, aunque se use `next start`, para que una ejecución local no se confunda con la tienda.
- **Ruta en el navegador:** la etiqueta `route` es la ruta de la página (`/de/katalog/client-fehler`), sin la query string. El layout no conoce la plantilla de cada página, así que el `data-route` previsto no se hizo. En el servidor sí es la plantilla (`router_path` de Next).
- **Analytics y Speed Insights con interruptor:** además de `VERCEL_ENV=production`, cada uno necesita `VERCEL_WEB_ANALYTICS=on` o `VERCEL_SPEED_INSIGHTS=on`. Esas variables se ponen después de activar cada herramienta en Vercel. Sin ellas, el merge no rompería producción: el script daría 404 y Lighthouse restaría en Buenas prácticas. Pasos en [docs/observability.md](../../docs/observability.md).
- **Peso medido (build local):**
  - Carga inicial: la isla `ErrorReporter` y los componentes de Vercel van en el mismo chunk del layout, unos **3 kB gzip** en total. El bundler incluye el código de Analytics aunque no se rendericen fuera de producción (también con `import()` condicional), pero no se ejecuta.
  - SDK diferido: **52 kB brotli**, más que los ~25 kB estimados. Solo se descarga tras un error en el navegador (el E2E de CA-5 lo comprueba).
- **Página de prueba:** `/[locale]/catalog/client-error` (`/de/katalog/client-fehler`, `/es/catalogo/error-cliente`), junto a la página de error de F-020. Tiene dos botones: uno lanza el error en un manejador de clic (lo ve el listener de `window`) y otro durante el render (lo captura `error.tsx`). Sus textos están en los mensajes de next-intl.
- **Errores que vienen del servidor:** llegan al navegador con `digest`. `reportClientError` los descarta, porque ya se informaron en el servidor y no deben contarse dos veces.
- **Integraciones del navegador:** se quitan `GlobalHandlers` (la isla ya escucha y limita a 5 eventos por página), `BrowserSession` y `BrowserTracing`.
- **Sentry falso:** `e2e/fake-sentry.ts`, puerto 3199. Playwright lo arranca solo con `OBSERVABILITY_TEST=on`. Un envelope que contiene `F-005-DOWN` recibe un 500, para el caso límite «Sentry no responde».
- **E2E:** no se usa `waitForLoadState("networkidle")` en la portada, porque en escritorio el banner animado nunca deja la red en reposo.
