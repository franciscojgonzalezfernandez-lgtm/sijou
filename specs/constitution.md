# Constitución del proyecto

Reglas que **ninguna feature puede saltarse**. Cada `plan.md` debe declarar que las cumple, o justificar por escrito cualquier excepción. Una excepción necesita la aprobación explícita del responsable técnico.

## I. Calidad web: Lighthouse (Rendimiento ≥ 84, resto ≥ 90)
- **Rendimiento ≥ 84; Accesibilidad, Buenas prácticas y SEO ≥ 90** en Lighthouse (el objetivo es 100 en las cuatro), con el perfil móvil, en todas las plantillas públicas y en los 3 idiomas.
- Lo verifica **Lighthouse CI** sobre el deploy de preview de cada PR. Si una puntuación baja de su umbral, el PR no se puede fusionar. (Rendimiento bajó de 90 a 85 el 30-11-2026 por decisión del responsable: en el preview compartido la puntuación varía unos puntos entre ejecuciones; y de 85 a 84 el 16-12-2026, por el mismo motivo: la portada dio 84 en CI sin cambios en ella.) Si una página baja de 100, el PR explica por qué.
- Presupuestos (p75, móvil): LCP < 2,5 s, INP < 200 ms, CLS < 0,1. JavaScript inicial por ruta pública ≤ 240 kB transferidos (comprimido), comprobado en Lighthouse CI con `resource-summary:script:size` (subió de 200 a 240 kB el 27-12-2026 por decisión del responsable, ADR-14). React y Next.js ya ocupan unos 180 kB; el resto del presupuesto es para la tienda y se gasta con cuidado (ver IX. Servidor primero).
- **Ninguna librería de terceros en la parte pública** sin justificarlo en el plan y medirlo antes y después.

## II. Accesibilidad
- Mínimo WCAG 2.2 AA, con contraste AAA en texto siempre que se pueda.
- Todo se puede usar con teclado y con lector de pantalla. HTML semántico antes que ARIA.
- axe-core sin violaciones en las pruebas de Playwright.

## III. SEO e internacionalización
- Ningún texto visible al cliente está escrito en el código: todo sale de los mensajes de next-intl o de la base de datos.
- Toda página pública tiene título, meta descripción, canonical, `hreflang` (es, en, de, x-default) y los datos estructurados que le correspondan.
- El HTML completo se renderiza en el servidor.

## IV. Integridad del dominio
- **El stock solo se modifica en transacciones** y siempre deja un registro en `stock_movement`. Ese registro nunca se edita ni se borra.
- **El dinero solo se mueve a través de Stripe.** Los webhooks son idempotentes y se verifica su firma.
- Los precios y los totales se calculan siempre en el servidor. Lo que envía el cliente nunca se da por bueno.

## V. Pruebas (obligatorias en cada feature)
- **Pruebas unitarias (Vitest)** de toda la lógica de dominio y de las utilidades. La lógica crítica (stock, FEFO, reservas, promociones, envío, cálculo de totales) se cubre al 100 % de ramas.
- **Pruebas E2E (Playwright)** del recorrido de cada historia de usuario, en móvil y escritorio, con axe en cada página visitada.
- Cada criterio de aceptación tiene al menos una prueba que cita su ID (`CA-n`). Sin pruebas no hay merge.
- Los servicios externos se sustituyen en las pruebas: Stripe en modo test con Stripe CLI para los webhooks, y emails capturados por un transporte de prueba.

## VI. Seguridad y privacidad
- Secretos solo en variables de entorno. Nunca se suben al repositorio, que es público.
- Mínimo de datos personales. Cumplimiento de nLPD y RGPD. No se guardan datos de tarjeta.
- Autorización en el servidor en cada acción del panel.

## VII. Simplicidad
- Se elige la solución más simple que cumpla la spec. Sin abstracciones "por si acaso".
- Cada dependencia nueva se justifica en el plan.

## VIII. Idioma
- Código, commits y PRs: inglés.
- Specs y documentación funcional: español.
- Panel: español. Tienda pública: es, en, de.

## IX. Servidor primero
- **Por defecto, todo es un Server Component** y la página llega al navegador como HTML completo. Al navegador se manda el mínimo de JavaScript.
- Un componente de cliente (`"use client"`) solo existe cuando hace falta una interacción que el HTML y el CSS nativos no resuelven (`<dialog>`, Popover API, `<details>`, formularios `GET` o con Server Actions). Cada uno se justifica en el plan, con lo que pesa, y es una isla pequeña: nunca una página o un layout entero.
- La parte pública no pide datos desde el navegador: los datos se leen en el servidor y se cachean.
- Una librería que solo se usa en el cliente cuenta contra el presupuesto de JavaScript (I) y se mide antes y después.
