# F-072 — Puesta en producción

| Campo | Valor |
|---|---|
| Estado | Aprobada (23-11-2026) |
| Prioridad | P0 |
| Requisitos PRD | — |
| Depende de | F-071, N-01, N-02, N-03 |

## Contexto
El paso a producción del 1 de febrero de 2027.

## Historias de usuario
- **HU-1** Como responsable de la tienda, quiero que la tienda esté en mi dominio, cobrando de verdad y visible en Google.

## Criterios de aceptación
- **CA-1** El dominio apunta a Vercel con HTTPS. Las variantes con `www` y sin `www` redirigen a una sola versión canónica.
- **CA-2** Stripe en modo live, con el webhook de producción registrado y verificado, y TWINT activo.
- **CA-3** El dominio de envío de emails está verificado y se han enviado emails de prueba a Gmail, Outlook y Proton sin que caigan en spam.
- **CA-4** Search Console verificado, con los sitemaps de los 3 idiomas enviados.
- **CA-5** Las alertas de Sentry y de los webhooks llegan a los dos administradores.
- **CA-6** Se han borrado los datos de prueba de producción y se han creado las cuentas de los dos administradores.
- **CA-7** Hay un plan de vuelta atrás documentado (volver al deploy anterior y restaurar la base de datos).
- **CA-8** Hay una guía breve en español para la administradora: alta de producto, lotes, pedidos, envíos, reembolsos y contenido.
- **Viene de F-025 (D-4):** con el dominio definitivo (N-01), poner `NEXT_PUBLIC_SITE_URL` al dominio, activar `SITE_INDEXABLE=on` en producción, redirigir `sijou-nu.vercel.app` al dominio con 301 y enviar `/sitemap.xml` a Google Search Console.
  - **Hace falta un despliegue nuevo** después de cambiar las variables: `SITE_INDEXABLE` se lee en el build. Sin él, la tienda sigue oculta para Google y no aparece ningún error.
  - **Comprobación final en el dominio:** `/robots.txt` ya no contiene `Disallow: /` a secas y enlaza el sitemap; el inicio, una categoría y una ficha no envían `X-Robots-Tag: noindex`; las URLs de `/sitemap.xml` usan el dominio definitivo.

## Estrategia de pruebas
- Prueba de humo en producción después del despliegue (lectura y una compra de prueba con reembolso).

## Casos límite y errores
- Si la prueba de humo falla, se vuelve al deploy anterior.

## Fuera de alcance
- Campañas de marketing de lanzamiento.

## Dudas
- Ninguna.

## Notas de otras features
- **F-018 (27-11-2026):** el registro de auditoría se conserva 10 años, pero el PITR de Neon solo cubre unos días. La puesta en producción incluye una exportación periódica de `audit_log` fuera de Neon. Además, `contactEmail` e `impressumAddress` de la Configuración tienen que estar rellenos antes del lanzamiento.
- **F-008 (29-11-2026):** para cumplir CA-6 se apaga `DEMO_DATA` en el entorno Production de Vercel y se despliega: el build retira el catálogo de demostración (los productos con historial de stock quedan archivados y sus categorías ocultas; plan de F-008, D-5). Se comprueba que no queda ningún producto «Demo ·» visible. Si no se quiere dejar ni ese rastro, se restaura la rama `main` de Neon a un punto anterior a F-008.
- **F-033 (14-12-2026):** mientras producción cobre con el *sandbox* de Stripe se crean pedidos de prueba. Para CA-6 hay que borrar también: los pedidos (`orders`, `orders_lines`), el contador (`order_counters`, para que el primer pedido real sea el 000001), los eventos (`stripe_events`) y los emails de esos pedidos. Después, seguir «Paso a real» de [docs/payments.md](../../docs/payments.md).
