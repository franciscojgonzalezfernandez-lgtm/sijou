# F-007 — Tareas

## Fase 1: email y contraseña
- [x] Dependencia `better-auth` fijada (1.7.29, ≥ 14 días)
- [x] Migración: tablas `auth_*` y `auth_attempts`; plantillas de email nuevas
- [x] Opciones de Better Auth (`src/lib/auth/options.ts`) y servidor perezoso sobre el pool de Payload
- [x] Límite de intentos por IP y por cuenta con HMAC (`src/lib/auth/attempts.ts`)
- [x] Server Actions: entrar, registrarse, verificar, reenviar, recuperar, nueva contraseña, salir
- [x] Carrito guardado en la cuenta y fusionado al entrar
- [x] Páginas: cuenta, registro, verificar, recuperar, nueva contraseña (es, en, de; noindex)
- [x] Emails de verificación, recuperación y «ya tienes cuenta» en los tres idiomas
- [x] Unitarias (`src/domain/auth` al 100 %), integración y E2E con axe
- [x] Cliente de prueba verificado en el seed (solo CI y previews)

## Fase 2: Google y Apple
- [ ] Credenciales OAuth del cliente (bloqueado: las da el cliente)
- [ ] Proveedores sociales, ruta de vuelta y vinculación con cuenta verificada (CA-8)
