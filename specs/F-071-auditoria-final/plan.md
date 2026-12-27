# F-071 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado (27-12-2026), con las dos propuestas |
| Spec | [spec.md](./spec.md) |
| Depende de | Todas las P0. La fase 1 no espera a nada |

## Resumen
La auditoría se parte en dos: lo que se comprueba solo, que se puede hacer ya y repetir en cada despliegue, y lo que necesita a una persona, un dispositivo o dinero de verdad. El resultado de las dos se escribe en `docs/launch-audit.md`.

## Alcance por fases
- **Fase 1, automática (ahora):** CA-1, CA-6 y la parte de CA-4 y CA-7 que se puede automatizar.
- **Fase 2, con personas (antes de abrir):** CA-2, CA-3, CA-5, CA-8 y el resto de CA-4 y CA-7. Espera a F-053 (textos legales), N-09 (contenido), N-01 (dominio) y Stripe en modo real.

## Qué se comprueba y cómo

| CA | Cómo | Quién | Fase |
|---|---|---|---|
| CA-1 Lighthouse | Tabla con las 4 notas por plantilla e idioma, sacada de Lighthouse CI en cada despliegue | Automático | 1 |
| CA-2 Speed Insights | Lectura del panel de Vercel | Responsable | 2 |
| CA-3 Lectores de pantalla | Guion paso a paso del recorrido de compra para VoiceOver y NVDA | Persona | 2 (el guion, en la 1) |
| CA-4 Navegadores | Recorridos E2E de la tienda en Firefox y en Safari de escritorio (motor WebKit), además de los tres perfiles actuales. Los dispositivos reales, a mano | Automático y persona | 1 y 2 |
| CA-5 Compra real | Tarjeta y TWINT por importe mínimo, y reembolso | Responsable | 2 |
| CA-6 Pruebas | Suite completa sobre el commit de lanzamiento | Automático | 1 |
| CA-7 Datos estructurados | Prueba que valida los campos que Google exige en ficha, artículo y preguntas frecuentes; Rich Results Test y Search Console, con el dominio | Automático y responsable | 1 y 2 |
| CA-8 Contenido | Lista de comprobación, con los productos sin completar en los 3 idiomas | Clienta | 2 |

## Decisiones
- **D-1. Plantillas que faltan en producción (CA-1).** La revisión de producción audita hoy inicio, listados fijos, contacto, búsqueda, cuenta, carrito y el catálogo de demostración. Faltan **blog, artículo, página de contenido, búsqueda con resultados y 404**, que solo se auditan en CI con datos de prueba. Se añaden leyendo del sitemap de producción el primer artículo y la primera página de cada idioma, sin direcciones escritas a mano. La 404 responde con error a propósito y Lighthouse la rechaza: se cubre con axe en los 3 idiomas. *(Al implementar se descartó medir su peso aparte: usa la misma estructura que el resto de páginas.)*
- **D-2. El informe se genera, no se escribe.** Un script convierte los resultados de Lighthouse CI en la tabla del informe y en el resumen de la ejecución de GitHub.
- **D-3. Firefox y Safari de escritorio, solo la tienda (CA-4).** Se ejecutan los recorridos públicos una vez por semana y a mano antes del lanzamiento, no en cada PR, para no alargarlo. *(Al implementar: el Firefox modificado que trae Playwright cierra las pestañas de la tienda, con y sin animación y con cualquier ajuste gráfico probado; el oficial, no. Por eso Firefox no usa los recorridos de Playwright: `scripts/release-firefox.ts` abre en el Firefox oficial cada tipo de página con la animación encendida y recorre menú, buscador, ficha, carrito, contacto e idioma. El pago con tarjeta no se prueba solo ni en Firefox ni en Safari de escritorio, donde el formulario de Stripe no carga con WebKit para Linux: va en la fase de personas.)*
- **D-4. Dependencias.** `pnpm audit --prod` del 27-12-2026: 0 críticas, 0 altas y 3 moderadas (`esbuild`, por `drizzle-kit`, y dos de `glob`, por Sentry), las tres en herramientas de compilación o migración. Se repite en el commit de lanzamiento.

## Decidido por el responsable (27-12-2026)
1. **Nota mínima de Rendimiento.** CA-1 pide ≥ 90 en las cuatro categorías, pero la constitución bajó Rendimiento a ≥ 84. *Decisión: usar 84 también aquí, que es lo que ya se exige en cada PR, y apuntar en el informe las plantillas por debajo de 90.*
2. **Orden respecto a F-026 (diseño visual).** F-026 sigue sin especificar y cambiaría justo las plantillas que se auditan. *Decisión: hacer ya la fase 1, que se repite sola, y dejar la fase 2 para después de F-026.*

## Constitución
- [x] **I. Lighthouse:** esta feature amplía lo que se mide; no añade JavaScript a la tienda.
- [x] **II. Accesibilidad:** guion manual y axe en dos navegadores más.
- [x] **V. Pruebas:** el script de la tabla y la validación de datos estructurados llevan unitarias.
- [x] **VI. Seguridad:** el informe es público: sin datos personales, claves ni direcciones internas.
- [x] **VII. Simplicidad:** sin dependencias nuevas; las máquinas de GitHub ya traen Firefox.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Las notas oscilan entre ejecuciones | Mediana de 3, como hoy |
| El catálogo de demostración se retira antes del lanzamiento | D-1 lee las direcciones del sitemap |
