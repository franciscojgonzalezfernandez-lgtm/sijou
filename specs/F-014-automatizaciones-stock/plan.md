# F-014 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (17-12-2026): el cliente pidió avanzar sin esperar su revisión y decidió el descuento por producto |
| Spec | [spec.md](./spec.md) |
| Depende de | F-013 (lotes, en producción), F-006 (cola de emails), F-021 (página «Ofertas» vacía) |

## Fases
- **Fase 1 (esta):** CA-1, CA-4, CA-5, CA-6, CA-7, CA-8, la parte «normal» de CA-3 y la parte visible de CA-2 (la página «Ofertas» lista las unidades en oferta con su precio y su fecha). Solo toca código de stock, el panel, el email y la página «Ofertas».
- **Fase 2:** comprar en «Ofertas» (CA-2 completa y la parte «oferta» de CA-3): una línea de carrito «en oferta», su precio en el checkout y el webhook consumiendo solo lotes en oferta. Toca carrito, checkout y webhook, que comparte con la sesión de pagos: se hace cuando esta confirme que no tiene esos ficheros abiertos.

Entre las dos fases las unidades en oferta se ven en «Ofertas» pero todavía no se pueden comprar. La tienda aún no está abierta al público.

## Decisiones
- **D-1. Descuento por producto.** Campo `offerDiscount` en el producto (porcentaje entero de 5 a 90, 30 por defecto), en la pestaña de precios. Precio de oferta = precio normal de la variante menos ese porcentaje, redondeado a 5 céntimos (la moneda más pequeña en Suiza), nunca por debajo de 0,05 CHF. No se acumula con promociones (F-017): la oferta ya es el descuento.
- **D-2. Un lote entero pasa a oferta.** Columna `offer_since` (fecha y hora, vacía = stock normal) en `lots`. Un lote está en oferta si `offer_since` tiene valor. Al pasar se escribe un movimiento con motivo nuevo `offer` («Paso a Ofertas»), `delta` 0 y la cantidad del lote (CA-1). La restricción `delta <> 0` pasa a aceptar 0 solo con ese motivo. Nunca se vuelve atrás.
- **D-3. Stock normal = lotes no caducados y no en oferta.** `availableStock`, `allocate`, `unitsAvailable` (F-063) y `consume` ignoran los lotes en oferta. Así el catálogo, el carrito, el checkout, los packs (caso límite: un componente solo en oferta deja el pack no disponible) y los avisos de reposición ven solo el stock normal sin tocar su código (CA-3, CA-8). La fase 2 añade a `consume` un parámetro para vender solo de lotes en oferta.
- **D-4. Retirada al terminar el día de caducidad.** F-013 D-1 vende un lote todo su día de caducidad. El proceso diario da de baja (motivo `expiry`, referencia `expiry`, autor sistema) los lotes con unidades cuya caducidad ya pasó, en oferta o no (CA-4). Se ejecuta de madrugada, así que en la práctica es «el día de la caducidad» que dice la spec, a las 0:00 del día siguiente.
- **D-5. Proceso diario `GET /api/stock/daily`.** Programación de Vercel (`vercel.json`, 03:00 UTC = 04:00/05:00 en Zúrich), protegido con `CRON_SECRET` como `/api/email/process`. Orden: retirar caducados, pasar a oferta los lotes cuya caducidad cae en los próximos `offerDaysBeforeExpiry` días, revisar stock bajo, encolar el resumen. Cada lote se procesa en su propia transacción, bloqueado `FOR UPDATE`, y la condición se vuelve a comprobar tras el bloqueo (`offer_since IS NULL`, `quantity_available > 0`): ejecutarlo dos veces no mueve nada dos veces, y si un día falla el siguiente procesa lo pendiente (CA-7).
- **D-6. Lote nuevo dentro de los N días** (caso límite): `receiveLot` lo crea ya en oferta, con su movimiento `offer`, y el panel avisa «El lote entra directamente en Ofertas».
- **D-7. Stock bajo una sola vez (CA-6).** Tabla `low_stock_alerts (variant_id PK, alerted_at)`. El proceso diario mira las variantes activas que no son packs, de productos publicados, con stock normal ≤ umbral (la misma regla que el color «bajo» de F-019): si no tienen fila, se crea y entran en el resumen; las que ya superan el umbral pierden su fila y podrán avisar otra vez. Diario y no en cada venta: la venta está en el webhook (sesión de pagos) y un aviso al día basta para reponer.
- **D-8. Un email de resumen al día (CA-5).** Plantilla nueva `stockDigest` en español (el panel está en español), a los emails de avisos de Ajustes (o al de contacto). Tres listas: lotes que han pasado hoy a oferta, lotes que caducan en los próximos `expiryWarningDays` días, variantes que acaban de bajar del umbral. Si las tres están vacías no se envía. Clave `stock-digest-{día}`: una ejecución repetida no duplica el email.
- **D-9. Página «Ofertas» (CA-2, parte visible).** Lista en caché (etiqueta de stock, como los listados) de los lotes en oferta con unidades de productos visibles, agrupados por variante: foto, producto y variante, precio de oferta y precio normal tachado, «Consumir preferentemente antes del {fecha}» (la más cercana) y unidades. Enlace a la ficha. Sin ofertas, el texto vacío actual. El proceso diario y `receiveLot` expiran la etiqueta del producto.

### Fase 2: comprar en «Ofertas» (aprobado por delegación, 21-12-2026)
- **D-10. Una línea de carrito «en oferta».** `CartLine.offer` (booleano). En la cookie, la tupla de la línea lleva un cuarto valor `1` solo si es de oferta: la versión no cambia y las cookies que ya existen siguen valiendo (sin cuarto valor = normal). Una línea se identifica por variante **y** bolsa: la misma variante puede estar dos veces, una normal y otra en oferta, cada una con su stock (D-3). Unir carritos (F-007) suma por variante y bolsa. Los formularios del carrito mandan `offer=1` en las líneas de oferta.
- **D-11. Precio y stock de la línea en oferta, leídos en el servidor.** Precio = `offerPrice(precio de la variante, descuento del producto)` (D-1), sin promoción (no se acumulan); precio original = el de la variante, así la fila «Descuentos» y el precio tachado muestran el ahorro sin tocar los totales. Stock = unidades de lotes en oferta no caducados. Un pack nunca está en oferta (sus lotes son de los componentes): una línea de oferta de un pack queda «no disponible». Si el lote se retira o se agota entre el carrito y el pago, la línea pasa a «agotada» como cualquier otra (F-030 CA-3).
- **D-12. Se ve que es de oferta.** En el carrito y en el resumen del checkout, la línea lleva «Oferta · consumir preferentemente antes del {fecha}» (la caducidad más cercana de sus lotes en oferta). La línea de Stripe lleva esa marca en su nombre, en el idioma del cliente; el pedido guarda ese nombre, así que el email de confirmación y el panel la muestran sin más. Además, columna `offer` en las líneas del pedido («Vendida de Ofertas» en el panel).
- **D-13. Stripe y webhook.** La línea de Stripe lleva `pool: "offer"` en sus metadatos y la huella del carrito la incluye. `orderDraft` lo lee; el webhook vende con `consume(..., pool: "offer")`, solo de lotes en oferta (CA-3). Sin unidades en oferta, la línea entra en el camino de falta de stock de F-033 (reembolso), nunca se sirve de stock normal. Las devoluciones (F-043, F-044) vuelven a los lotes de los que salió cada unidad, así que lo de oferta vuelve a oferta.
- **D-14. Botón en «Ofertas».** Cada tarjeta lleva un formulario «Añadir al carrito» (una unidad, variante y `offer=1`), acción de servidor que comprueba todo otra vez y, sin JavaScript, lleva al carrito. La página sigue en caché: el formulario no depende del cliente. El botón queda por encima del enlace de la tarjeta.

Fase 2 — pruebas: unitarias del carrito (cookie con y sin cuarto valor, dos líneas de la misma variante, `reconcile` por clave, unir carritos), del checkout (metadato y huella) y de `orderDraft` (bolsa leída); integración del webhook (vende de oferta, falta de oferta → reembolso aunque haya stock normal) y del carrito (precio y stock de oferta); E2E: «Ofertas» → añadir → carrito con la marca y el precio → axe.

## Datos
Migración: `lots.offer_since`, `products.offer_discount`, motivo `offer` en el enum de movimientos, restricción de `delta`, tabla `low_stock_alerts`, plantilla `stockDigest` en el enum de emails.

## Lógica de dominio (`src/domain/stock/offers.ts`, cobertura 100 %)
- `offerPrice(precio, porcentaje)` → precio de oferta (D-1).
- `goesOnOffer(lote, hoy, N)` → si el lote debe pasar a oferta.
- `mustRetire(lote, hoy)` → si el lote ha caducado y tiene unidades.
- `lowStockChanges(variantes, avisadas, umbral)` → cuáles avisar y cuáles dejar de recordar.
- `digestIsEmpty(resumen)`.
- `availableStock` y `allocate` ignoran los lotes en oferta (D-3).

## Comprobación de la constitución
- I: «Ofertas» es una página en caché, sin JavaScript nuevo.
- II: lista semántica con precio tachado accesible (texto «Antes»); axe en el E2E.
- III: textos de la tienda en es, en, de; el email al administrador en español (panel en español).
- IV: cada cambio de stock en una transacción con su movimiento; el paso a oferta también deja movimiento.
- V: unitarias 100 % del dominio, integración del proceso diario (dos ejecuciones → un movimiento), E2E.
- VII: un solo proceso diario; sin tablas ni servicios nuevos salvo `low_stock_alerts`.

## Pruebas
- Unitarias: funciones de `offers.ts`; `availableStock` y `allocate` con lotes en oferta.
- Integración: proceso diario dos veces → un movimiento `offer` y una baja `expiry` por lote; lote nuevo dentro de N días entra en oferta; `consume` no toca lotes en oferta; aviso de stock bajo una vez y otra vez tras reponer; resumen encolado una vez y no encolado si está vacío.
- E2E: lote que caduca dentro de N días → tras el proceso diario aparece en «Ofertas» con su fecha y precio y la ficha no lo cuenta; lote caducado → retirado; resumen capturado en el panel de emails. axe.

## Riesgos
| Riesgo | Gravedad | Mitigación |
|---|---|---|
| El cambio en `availableStock`/`consume` cambia lo que vende el webhook | Alta | Solo deja fuera lotes en oferta, que hoy no existen; integración que vende con y sin lotes en oferta |
| Doble movimiento si el proceso se solapa | Media | Bloqueo por lote y condición repetida tras el bloqueo |
| Email diario sin interés | Baja | No se envía si no hay nada |
| Ofertas visibles sin poder comprarse hasta la fase 2 | Baja | Tienda cerrada al público; fase 2 coordinada con pagos |
