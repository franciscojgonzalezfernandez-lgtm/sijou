# F-053 — Plan técnico

Estado: Aprobado por delegación (16-12-2026): el responsable pidió avanzar sin su intervención en las features no bloqueadas, salvo los pagos. Los textos legales siguen dependiendo de N-06: esta feature prepara dónde van, cómo se versionan y dónde se enlazan.

## Resumen técnico
1. Las páginas de F-050 ganan el tipo **«Legal»** con un subtipo fijo: Impressum, Condiciones, Privacidad, Cambios y devoluciones, Envíos. Una sola página publicada por subtipo.
2. Cada página legal lleva **versión** y **fecha de entrada en vigor**, obligatorias para publicar, y las muestra arriba del texto.
3. El **Impressum** añade solo los datos de la Configuración (nombre, dirección, email): no se copian a mano.
4. El pie gana el grupo **«Legal»**, siempre visible, con las páginas legales publicadas en orden fijo.
5. El **checkout** enlaza a las condiciones y a la privacidad antes del formulario de pago, sin casilla.
6. El **pedido** guarda la versión de las condiciones vigente al crearlo.

## Decisiones
| # | Decisión | Por qué |
|---|---|---|
| D-1 | Lo legal es un tipo más de página (F-050 D-5), no una colección nueva | Mismo editor, slug, SEO, vista previa y comprobación para publicar |
| D-2 | Subtipo único: publicar una segunda página del mismo subtipo se rechaza con un mensaje claro | El pie, el checkout y el pedido necesitan saber cuál es «la» página de condiciones |
| D-3 | La versión es texto libre (p. ej. «2027-1») y la fecha, un día. El historial de textos es el registro de auditoría (F-018), que guarda antes y después 10 años | Evita duplicar textos; la auditoría ya es inalterable |
| D-4 | El pedido guarda `termsVersion` («versión · fecha») leída al crear el pedido en el webhook | El texto vigente al pagar es el mismo que segundos antes al abrir el pago; sin condiciones publicadas queda vacío |
| D-5 | Sin banner de cookies (CA-5): solo hay cookies técnicas. Una prueba E2E lista las cookies tras recorrer la tienda y falla si aparece alguna fuera de la lista permitida | Si alguien añade una cookie no esencial, CI lo detecta antes de producción |
| D-6 | CA-6 (precio por unidad) ya lo cumple F-022; aquí solo se añade la prueba que lo comprueba en ficha y listado | No duplicar |
| D-7 | El texto del botón de Stripe para Alemania y el formulario modelo de desistimiento son contenido de la asesoría (N-06) | Fuera de alcance según la spec |
| D-8 | Las páginas de muestra para pruebas dicen «(muestra)» y no contienen texto legal real; en producción no se crea ninguna | Nada inventado en la tienda real |

## Modelo de datos
| Colección | Cambio |
|---|---|
| `pages` | `kind` gana `legal`; nuevos `legal` (impressum, terms, privacy, returns, shipping), `legalVersion`, `legalDate` |
| `orders` | nuevo `termsVersion` (texto, solo lectura) |

Una migración que solo añade.

## Rutas, acciones y contratos
- Sin rutas nuevas: las páginas legales usan `/paginas/{slug}`.
- `getLegalLinks(locale)`: las páginas legales publicadas, en orden fijo, para el pie y el checkout (caché del catálogo).
- `currentTermsVersion(payload)`: lectura sin caché para el webhook.

## Lógica de dominio
`src/domain/pages/legal.ts`: orden de los subtipos, qué falta a una página legal (versión, fecha), etiqueta de versión y conflicto de subtipo.

## Componentes de interfaz
Server Components. Cabecera de versión en la página, grupo «Legal» en el pie, aviso con enlaces en el checkout. Ninguna isla nueva.

## Pruebas
- Unitarias: `legal.ts` al 100 %.
- Integración: publicar sin versión se rechaza; segundo subtipo igual se rechaza; `currentTermsVersion`; el pedido guarda la versión.
- E2E: pie con «Legal» en los 3 idiomas (CA-2), enlaces en el checkout (CA-3), versión y fecha visibles (CA-4), cookies permitidas (CA-5), precio por unidad (CA-6), axe.
- Lighthouse: una página legal de muestra en los 3 idiomas.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| El checkout y los pedidos son de la sesión de pagos | Cambios mínimos y aditivos; se avisa a esa sesión |
| Una página legal despublicada deja el pie sin enlace | El panel avisa al despublicar una página legal |
