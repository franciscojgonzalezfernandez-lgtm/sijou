# F-051 — Plan técnico

Estado: Aprobado por delegación (15-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. Las decisiones propias están en «Decisiones» para que pueda revisarlas.

## Resumen técnico
1. Colección **`posts`** («Artículos») y colección **`post-categories`** («Temas del blog»). Reutilizan de F-050 el estado borrador/publicado, la comprobación de los 3 idiomas, el editor, la vista previa y el historial de slugs.
2. Un artículo se ve en la tienda cuando está publicado **y** su fecha de publicación ya llegó (CA-3). La caché de cada lista dura hasta la próxima fecha programada, como las colecciones con fechas (F-012).
3. Rutas: índice `/blog`, temas `/blog/tema/{slug}` (`/blog/topic/`, `/blog/thema/`) y artículos `/blog/{slug}`; las listas con paginación como las de productos (F-021).
4. Los productos relacionados se dibujan con la misma tarjeta que los listados (precio y estado, CA-5).

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | El autor es un texto en el artículo, con «Sijôu» por defecto; no una relación con los usuarios del panel | Mínimo de datos personales; el autor que se publica no tiene por qué ser quien edita |
| D-2 | Programar = publicado con fecha futura. No hace falta ningún proceso programado: la tienda compara con la hora al leer, y la caché caduca justo a esa hora | Es lo mismo que ya hacen las colecciones con fechas; sin cron no hay nada que pueda fallar |
| D-3 | Tiempo de lectura: palabras del contenido ÷ 200, redondeado hacia arriba, mínimo 1 minuto, igual en los 3 idiomas | Cifra habitual de lectura en pantalla; suficiente para orientar |
| D-4 | Tres temas iniciales (Ingredientes, Uso, Rituales) se crean con los datos de muestra en los 3 idiomas; la tienda los puede cambiar | Los pide CA-4 y sus nombres son genéricos |
| D-5 | «Blog» entra como enlace fijo del menú, después de «Ofertas», solo si hay algún artículo visible | Es la puerta de entrada del tráfico SEO; un enlace a un blog vacío no |
| D-6 | Los enlaces internos de los textos (F-050) pueden apuntar a artículos, y cada ingrediente del glosario puede enlazar artículos | Cierra F-050 D-4 |
| D-7 | Lista de 12 artículos por página, del más reciente al más antiguo | Con imagen y extracto, 12 caben bien en móvil y escritorio |

## Modelo de datos
| Colección | Campos |
|---|---|
| `posts` | `status`, `publishedAt`, `name`, `slug`, `excerpt`, `content`, `image` (con alternativo obligatorio para publicar), `categories[]`, `products[]`, `author`, `seo.title`, `seo.description` |
| `post-categories` | `status`, `name`, `slug`, `description`, `position` |
| `ingredients` | gana `posts[]` |

Textos traducibles salvo fechas y relaciones. `slug-history.kind` gana `post` y `post-category`; `audit-log.entity`, `posts` y `post-categories`. Una sola migración, que solo añade.

## Rutas, acciones y contratos
- `/[locale]/blog`, `/[locale]/blog/page/[page]`, `/[locale]/blog/topic/[slug]`, `/[locale]/blog/topic/[slug]/page/[page]`, `/[locale]/blog/[slug]`: 404 real desde el proxy si no existe o no es visible aún; 301 si el slug es antiguo.
- `GET /api/posts/:id/readiness`, `GET /api/post-preview?id=&locale=` (solo panel).

## Lógica de dominio (`src/domain/blog/`)
| Archivo | Qué hace |
|---|---|
| `schedule.ts` | Si un artículo se ve a una hora dada y cuándo cambia la próxima vez la lista (CA-3) |
| `reading-time.ts` | Minutos de lectura de un texto enriquecido (CA-6) |
| `readiness.ts` | Qué falta para publicar, por idioma (CA-2) |

`src/domain/seo/json-ld.ts` gana `articleJsonLd()`.

## Componentes de interfaz
Todo Server Components: tarjeta de artículo, lista paginada (reutiliza la paginación de F-021), artículo (reutiliza el texto enriquecido de F-050) y rejilla de productos (la de los listados). **Ninguna isla nueva.**

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse.** Sin JavaScript nuevo. Índice, un tema y un artículo de muestra entran en Lighthouse CI en los 3 idiomas (CA-8).
- [x] **II. Accesibilidad AA.** HTML semántico (`article`, `time`), alternativo obligatorio, axe en E2E.
- [x] **III. SEO e i18n.** Título, descripción, canonical, `hreflang`, sitemap, `BreadcrumbList`, `Article`, Open Graph con la imagen.
- [x] **IV. Integridad del dominio.** No toca stock ni dinero.
- [x] **V. Pruebas.** Unitarias (programación, tiempo de lectura, preparación), integración y E2E citando cada CA.
- [x] **VI. Seguridad y privacidad.** El autor no es un usuario; vista previa solo con sesión del panel.
- [x] **VII. Simplicidad.** Sin cron (D-2); reutiliza F-050, F-021 y F-025.
- [x] **IX. Servidor primero.** Sin componentes de cliente.

## Riesgos y alternativas
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| Un artículo programado sale tarde por la caché | Media | La caché de cada lista caduca a la hora del siguiente artículo programado (D-2); prueba E2E con una fecha a pocos segundos |
| Alegaciones de salud (L-07) | Media | Fuera del código (CA-7): revisión editorial |
| Un artículo con slug `page` o `topic` (o su traducción) chocaría con las rutas del blog | Baja | Esos slugs se reservan: el panel no deja usarlos |
| Choque de migraciones con F-032/F-033 | Baja | Migración que solo añade |

**Alternativas descartadas:** borradores y versiones de Payload con `scheduledPublish` (necesita un proceso de jobs y tablas de versiones); categorías del catálogo reutilizadas como temas (mezclaría el menú de productos con el blog).
