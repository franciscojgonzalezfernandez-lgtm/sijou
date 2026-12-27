# Auditoría de lanzamiento (F-071)

Estado de cada criterio de la [spec](../specs/F-071-auditoria-final/spec.md). La parte automática se repite sola en cada despliegue; la que hacen personas espera al diseño visual (F-026), al contenido y al dominio.

| CA | Qué | Estado |
|---|---|---|
| CA-1 | Lighthouse en todas las plantillas y en los 3 idiomas | ✅ 27-12-2026, ver abajo. Se repite sobre la versión de lanzamiento |
| CA-2 | Speed Insights sin páginas en rojo | ⬜ Necesita visitas reales |
| CA-3 | Recorrido con VoiceOver y NVDA | ⬜ [Guion listo](./screen-reader-script.md) |
| CA-4 | Navegadores | 🔨 Automático en Chrome y Safari de móvil, y en Chrome, Firefox y Safari (motor WebKit) de escritorio. Faltan los dispositivos reales, Edge y pagar con tarjeta en Firefox y en un Safari real |
| CA-5 | Compra real con tarjeta y TWINT, y reembolso | ⬜ Necesita Stripe en modo real |
| CA-6 | Todas las pruebas sobre la versión de lanzamiento | ⬜ |
| CA-7 | Datos estructurados | 🔨 Comprobados en cada PR. Faltan Rich Results Test y Search Console, con el dominio |
| CA-8 | Contenido completo | ⬜ Clienta |

## Lighthouse (27-12-2026)

Producción, móvil, mediana de 3 ejecuciones, 14 páginas en cada idioma: portada, listados fijos, contacto, fichas, categoría y colección de demostración, catálogo de componentes, buscador, cuenta y carrito vacío y con productos.

| Categoría | Mínimo exigido | Peor página | Mejor página |
|---|---:|---:|---:|
| Rendimiento | 84 | 91 | 100 |
| Accesibilidad | 90 | 100 | 100 |
| Buenas prácticas | 90 | 100 | 100 |
| SEO | 90 | 100 | 100 |

- Ninguna página baja de 90 en Rendimiento.
- SEO se mide sin la comprobación de que los buscadores pueden entrar: la tienda se oculta a propósito hasta el lanzamiento (F-072), y esa comprobación queda para entonces.
- JavaScript por página: entre 220 y 231 kB, con un límite de 240 kB.
- Blog, artículo, páginas de contenido y búsqueda con resultados se auditan en cada PR con contenido de muestra y, en producción, desde el primer despliegue posterior a este documento.
- La página 404 no la puede puntuar Lighthouse (responde con error a propósito): se revisa con axe en los 3 idiomas.
- La tabla completa de cada despliegue está en el resumen de su ejecución «Deployment checks» en GitHub.

## Dependencias (27-12-2026)

`pnpm audit --prod`: 0 críticas, 0 altas y 3 moderadas, las tres en herramientas de compilación o migración (`esbuild` por `drizzle-kit`, y dos de `glob` por Sentry). Se repite sobre la versión de lanzamiento.

## Hallazgos

| Fecha | Origen | Hallazgo | Estado |
|---|---|---|---|
| 27-12-2026 | Revisión de textos | El alemán mezclaba «Sie» y «du»; la guía de marca pide «du» | Corregido, con una prueba que lo vigila |
| 27-12-2026 | Lighthouse | La revisión de producción estaba siempre en rojo por el límite de JavaScript | Límite en 240 kB (ADR-14) |
| 27-12-2026 | Pruebas en Firefox | El Firefox modificado de las pruebas se cierra en la tienda; el oficial (159 y 162), no | Cada semana se recorre la tienda en el Firefox oficial |
| 27-12-2026 | Blog | Error 500 si la página se renovaba en los últimos 30 segundos antes de un artículo programado. Podía afectar también a portada, páginas y artículos con cambios programados | Corregido, con prueba |
| 27-12-2026 | Portada | Al girar el banner, la página se quedaba sin su título principal para lectores de pantalla | Corregido, con prueba |
| 27-12-2026 | Toda la tienda | Una visita que coincidía con un guardado del panel podía dejar la página antigua hasta el siguiente guardado | Corregido: la caché se limpia otra vez 10 s después de guardar |
