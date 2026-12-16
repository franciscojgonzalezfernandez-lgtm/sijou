# F-050 — Plan técnico

Estado: Aprobado por delegación (14-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. Las decisiones propias están en «Decisiones» para que pueda revisarlas.

## Resumen técnico
1. Colección **`pages`** («Páginas») con un tipo: texto, preguntas frecuentes o glosario. Las tres comparten título, slug, contenido, imagen y SEO.
2. Colección **`ingredients`** («Ingredientes»): las entradas del glosario.
3. Una ruta pública, `/paginas/{slug}` (`/pages/`, `/seiten/`), que dibuja la página según su tipo.
4. La comprobación para publicar lee el documento ya guardado, en los 3 idiomas y dentro de la misma transacción; si falta algo, lanza el error y la base de datos deshace el guardado.
5. Vista previa con el modo borrador de Next, igual que la portada (F-024).

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | Las páginas viven bajo un segmento propio y no en la raíz | En la raíz ya están las categorías: un slug igual ocultaría una de las dos |
| D-2 | Estados borrador y publicada, sin versiones. Editar una página publicada se ve al guardar | Es lo que pide CA-1 y lo mismo que productos y categorías. «Previsualizar antes de publicar» (CA-6) se cumple con el borrador |
| D-3 | Las propiedades de un ingrediente son texto sin formato | Son una o dos frases; un editor completo por entrada no aporta |
| D-4 | Los enlaces del glosario a artículos llegan con F-051 | La colección de artículos aún no existe |
| D-5 | Las páginas legales no se crean aquí: las crea F-053 con este mismo tipo | Sus textos dependen de N-06 |
| D-6 | Un enlace interno a algo no publicado se muestra como texto normal en la tienda y se avisa en el panel | Nunca lleva a un 404 |

## Modelo de datos
| Colección | Campos |
|---|---|
| `pages` | `kind` (texto, preguntas, glosario), `status`, `name`, `slug`, `content`, `headerImage`, `questions[]` (`question`, `answer`), `seo.title`, `seo.description`, `showInMenu`, `showInFooter`, `position` |
| `ingredients` | `status`, `name`, `inci`, `properties`, `products[]` |

Textos traducibles salvo `inci`, que es internacional. `slug-history.kind` y `audit-log.entity` ganan sus valores nuevos. Una sola migración, que solo añade.

## Rutas, acciones y contratos
- `/[locale]/pages/[slug]`: 404 real desde el proxy si no existe; 301 si el slug es antiguo (F-025 CA-8).
- `GET /api/pages/:id/readiness` e `/api/ingredients/:id/readiness` (solo panel): qué falta y avisos de enlaces rotos.
- `GET /api/page-preview?id=&locale=` (solo panel): activa el modo borrador y abre la página. La dirección de destino se construye en el servidor.

## Lógica de dominio (`src/domain/pages/`)
| Archivo | Qué hace |
|---|---|
| `readiness.ts` | Qué falta para publicar, por idioma |
| `glossary.ts` | Orden alfabético por idioma e índice por letra (Á y Ä van con la A) |
| `content.ts` | Enlaces internos e imágenes que contiene un texto enriquecido |

`src/domain/seo/json-ld.ts` gana `faqJsonLd()`.

## Componentes de interfaz
Todo Server Components. Los desplegables son `<details>` nativos: teclado y lector de pantalla sin JavaScript. El índice por letra son enlaces a anclas. **Ninguna isla nueva.**

El editor de las páginas solo ofrece lo de CA-2: párrafo, H2 a H4, negrita, cursiva, listas, cita, enlace e imagen.

## Dependencias nuevas
Ninguna.

## Comprobación de la constitución
- [x] **I. Lighthouse.** Sin JavaScript nuevo. Una página de cada tipo se añade a Lighthouse CI en los 3 idiomas.
- [x] **II. Accesibilidad AA.** HTML semántico, texto alternativo obligatorio para publicar, axe en las E2E de la tienda y del panel.
- [x] **III. SEO e i18n.** Título, descripción, canonical, `hreflang`, sitemap, `BreadcrumbList` y `FAQPage`. Textos de interfaz en next-intl.
- [x] **IV. Integridad del dominio.** No toca stock ni dinero.
- [x] **V. Pruebas.** Unitarias, de integración y E2E, citando cada CA.
- [x] **VI. Seguridad y privacidad.** El contenido se dibuja desde el árbol del editor, nunca como HTML escrito a mano. Vista previa solo con sesión del panel.
- [x] **VII. Simplicidad.** Reutiliza slugs, historial, auditoría, lista «Para publicar» y aviso de vista previa.
- [x] **IX. Servidor primero.** Sin componentes de cliente en la tienda.

## Riesgos y alternativas
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| Choque de migraciones con F-032/F-033, en curso en otra rama | Media | Migración que solo añade; la segunda en fusionarse regenera la suya |
| El menú de escritorio se llena | Baja | Por defecto ninguna página está en el menú; la barra ya salta de línea |
| Un guardado deshecho deja la caché vaciada | Baja | Solo se vacía después de comprobar; vaciarla de más no muestra datos falsos |

**Alternativas descartadas:** un global por página fija (cada página nueva pediría código); versiones y borradores de Payload (tablas duplicadas para algo que la spec no pide).
