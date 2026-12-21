# F-070 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Fase 1 aprobada por delegación (16-12-2026): el cliente pidió avanzar sin esperar su revisión |
| Spec | [spec.md](./spec.md) |
| Depende de | Todas las P0. La fase 1 solo toca lo que ya existe; el resto espera a los pagos (F-042 a F-045) |

## Alcance por fases
- **Fase 1 (esta PR):** CA-4 (acciones del panel) y CA-5 (dependencias).
- **Fase 2, al cerrar los pagos:** CA-1 (CSP con nonces: obliga a renderizar cada página en cada visita y hay que medir el coste en Lighthouse antes de decidir), CA-2 (límites que faltan, incluido el checkout, de la sesión de pagos), CA-3 (ASVS nivel 1), CA-6 (restauración en una rama de Neon), CA-8 (webhooks de pagos) y CA-9 (análisis completo).
- **Fase 2a (21-12-2026, aprobada por delegación: el responsable pidió avanzar sin parar con lo que no necesita su revisión, salvo los pagos):** CA-3 y CA-9 sobre todo lo que no son pagos ([asvs.md](./asvs.md)), con sus arreglos, y CA-2 en la búsqueda (D-3).
- **Ya cumplido por otras features:** CA-7 (secretos solo en Vercel; el trabajo `secrets` de CI escanea cada PR), límites de entrar, registrarse y recuperar la contraseña (F-007) y del contacto (F-052), cron del email con `CRON_SECRET` (F-006), webhook de Stripe firmado e idempotente (F-033).

## Decisiones
- **D-1. Una prueba que se recorre sola (CA-4).** Prueba de integración que lee la configuración de Payload y, como visitante sin sesión del panel, intenta crear, cambiar y borrar en **todas** las colecciones, leer las privadas y leer y cambiar **todos** los globales, y llama a **todos** los endpoints propios. Espera siempre un rechazo (401 o 403). Una colección, global o endpoint nuevo queda cubierto sin tocar la prueba; las colecciones con lectura pública están en una lista explícita. Los clientes de la tienda entran con Better Auth (F-007), que nunca da un usuario de Payload: para el panel son ese visitante (el E2E de F-007 ya comprueba `/api/users/me` con la cookie de un cliente).
- **D-2. Dependencias sin avisos altos ni críticos (CA-5).** Las cinco alertas altas de `pnpm audit --prod` vienen de dependencias de otras dependencias (`happy-dom` de Lexical, `minimatch` de Sentry, `ws` de Payload, `dompurify` del editor del panel). Se fuerzan las versiones corregidas con `overrides` en `pnpm-workspace.yaml`, todas publicadas hace más de 14 días (`minimumReleaseAge`). Cada línea se quita cuando la dependencia que la trae se actualice. No se añade `pnpm audit` como paso obligatorio de CI: una alerta nueva bloquearía PRs que no tienen nada que ver; se revisa en la fase 2 y antes del lanzamiento (F-071).

- **D-3. Búsqueda sin contador por IP (CA-2).** La búsqueda no consulta la base de datos: busca en un índice en memoria que se rehace al cambiar el catálogo, y las sugerencias se sirven además desde la CDN. Un contador por IP en Postgres costaría una escritura por tecla, más que el abuso que frena. El límite es el coste acotado de cada consulta (100 caracteres como máximo) y una clave de caché por palabras normalizadas (`searchKey`), para que variantes de una consulta no llenen la caché. Si hiciera falta más, una regla de límite en el firewall de Vercel, sin código.
- **D-5. CSP estricta (CA-1): dato para decidir (21-12-2026).** La guía de Next 16 dice que una CSP con nonces es incompatible con el prerenderizado parcial (`cacheComponents`), que es lo que hoy da el rendimiento de la tienda: cada página pasaría a renderizarse en cada visita. La alternativa sin nonces (hashes con `experimental.sri`) no cubre los scripts en línea con los que Next.js hidrata la página, así que necesitaría `'unsafe-inline'` en `script-src`. Propuesta para la sesión de pagos: una CSP de lista de orígenes (`script-src`, `connect-src`, `img-src` y `frame-src` limitados a la tienda, Stripe, Vercel y Sentry) con `'unsafe-inline'`, probada con el checkout de Stripe y las subidas del panel. Los nonces solo si el responsable acepta la caída de rendimiento medida en Lighthouse.
- **D-6. CSP de orígenes, primero en modo informe (CA-1, 21-12-2026, aprobado por delegación).** La política de D-5 (`src/domain/security/csp.ts`) se envía como `Content-Security-Policy-Report-Only` en todas las respuestas, con los informes al endpoint de seguridad de Sentry que sale de `SENTRY_DSN`. No bloquea nada: permite ver en visitas reales (el checkout de Stripe, las subidas del panel, Vercel Analytics) qué bloquearía. La CSP aplicada sigue siendo la de siempre (`frame-ancestors`, `base-uri`, `object-src`). Cuando Sentry pase una semana sin informes que no sean de extensiones del navegador, la misma política pasa a `Content-Security-Policy` en una PR aparte. Los nonces siguen pendientes de la decisión del responsable (D-5).
- **D-7. Límite de sesiones de checkout (CA-2, 21-12-2026).** Cada sesión nueva de Stripe se cuenta por IP (hash con clave, como en F-007 D-7) en la tabla de intentos: 20 en 15 minutos. Una sesión ya abierta para el mismo carrito se reutiliza sin contar, porque no llama a Stripe. Cambiar el carrito abre otra, por eso el margen es amplio. Pasado el límite, el carrito muestra el aviso que ya existe («Ahora mismo no se puede iniciar el pago. Inténtalo de nuevo en unos minutos.»), sin textos nuevos. La compra como invitado no cambia.
- **D-4. Hallazgos de la revisión (CA-3, CA-9).** Se arreglan en esta fase todos los que no cambian una decisión de otra spec. Los que sí (contraseña mínima de clientes, registro previo de una dirección ajena) quedan anotados en `asvs.md` para el responsable.

## Pruebas
- Integración: `src/lib/admin-access.integration.test.ts` (D-1).
- Unitarias, integración, E2E y Lighthouse completos con las versiones forzadas (D-2).

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Una versión forzada rompe el editor o el texto enriquecido | Suite completa y E2E del panel en CI; `happy-dom` solo lo usa Lexical en el servidor |
| Lista de lectura pública desactualizada | Una colección nueva privada por defecto falla la prueba hasta decidir |
