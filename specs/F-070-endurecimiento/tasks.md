# F-070 — Tareas

## Fase 1
- [x] Prueba de acceso del panel sobre colecciones, globales y endpoints propios (CA-4)
- [x] `overrides` para las alertas altas de `pnpm audit --prod` (CA-5)

## Fase 2a (sin pagos)
- [x] CA-3 y CA-9: revisión ASVS nivel 1 y análisis asistido por IA de todo lo que no son pagos ([asvs.md](./asvs.md))
- [x] Arreglos H-1 a H-3 y H-5 a H-10, con sus pruebas
- [x] CA-2 búsqueda (D-3)
- [x] H-11 (12 caracteres) y H-12 (contraseña después de verificar), decididos por el responsable el 21-12-2026

## Fase 2 (al cerrar los pagos)
- [x] CA-1 CSP de orígenes en modo informe, con informes a Sentry (D-6)
- [ ] CA-1 aplicar la CSP de orígenes cuando Sentry no muestre informes legítimos (D-6)
- [ ] CA-1 CSP con nonces: solo si el responsable acepta la caída de rendimiento (D-5)
- [x] CA-2 sesiones de checkout (D-7)
- [x] CA-3 revisión ASVS nivel 1 del checkout y los pagos ([asvs.md](./asvs.md), P-1 a P-6)
- [ ] CA-6 restauración en una rama de Neon, documentada
- [x] CA-8 webhooks de pagos ([asvs.md](./asvs.md))
- [x] CA-9 análisis de seguridad asistido por IA (pagos incluidos)
- [x] Alertas altas y críticas de `pnpm audit` a 24-12-2026: 0 (quedan 3 moderadas: `esbuild` de `drizzle-kit` y `glob` de Sentry, solo en desarrollo y compilación)
- [ ] `pnpm audit` antes del lanzamiento (F-071)
