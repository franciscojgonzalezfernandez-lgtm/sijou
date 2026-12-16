# F-063 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Aprobado por delegación (16-12-2026): el cliente pidió avanzar sin esperar su revisión |
| Spec | [spec.md](./spec.md) |
| Depende de | F-007 (cuentas, en producción), F-013 (stock), F-006 (cola de emails), F-034 (cuenta) |

## Alcance
CA-1 a CA-7. **CA-8** (suscriptores por variante en el panel) se entrega con **F-062**, que crea ese panel; mientras tanto el número se puede consultar en la base de datos. «Después de servir las reservas» (CA-4) se aplica cuando exista F-060: hoy no hay reservas.

## Decisiones
- **D-1. Tabla propia `restock_notices`** fuera del esquema de Payload, como `wishlist` (F-034 D-10): `id`, `user_id` (cascada con la cuenta), `variant_id` (cascada con la variante), `created_at`, `notified_at`. Un índice único parcial `(user_id, variant_id) WHERE notified_at IS NULL` garantiza una suscripción activa por cliente y variante (CA-3). Al avisar se rellena `notified_at` y la suscripción termina (CA-5); la fila se queda para que la cuenta muestre «Avisado el …». Como mucho 100 avisos activos por cuenta.
- **D-2. Quién puede suscribirse (CA-1, CA-2).** Solo con sesión (F-007 solo deja entrar con el email verificado; el servidor lo vuelve a comprobar). Solo variantes activas de productos visibles, reponibles (`restockType = replenishable`) y que no son packs, y solo si hoy no tienen unidades disponibles. Si no, la acción no hace nada.
- **D-3. Detectar el «de 0 a más de 0» dentro de la transacción del stock (CA-4).** `receiveLot` y `adjustLot` (las dos únicas operaciones que suben stock, F-013) calculan las unidades disponibles de la variante (lotes no caducados) antes y después del cambio, en la misma transacción y con los lotes bloqueados. Si antes había 0 y después más de 0, `notifyRestocked(tx, variantId)` encola un email por suscripción activa (clave `restock-{id}`, idempotente) y marca `notified_at`. Todo en la misma transacción: si el stock no se guarda, no se avisa; si se avisa, es exactamente una vez. Un lote ya caducado no cuenta.
- **D-4. Envío por lotes (CA-7).** El email entra en la cola de F-006, que envía como mucho 20 por pasada (después de la respuesta y con la programación cada 10 minutos) y reintenta los fallos: nunca supera el límite del proveedor.
- **D-5. El email (CA-4).** Plantilla `restock` en el idioma de la cuenta (`auth_user.locale`, si no el español): nombre del producto y de la variante en ese idioma y botón a la ficha con `?v={sku}` (abre esa variante, F-022 CA-4).
- **D-6. El botón en la ficha sin romper la caché (CA-1, CA-3).** Igual que el corazón de F-034 D-11: debajo del bloque de compra, por cada variante agotada que cumpla D-2, un formulario «Avísame cuando vuelva» dentro de su `data-panel` (el selector de variantes lo muestra con su variante). Una isla cliente pide `GET /api/account/notices` (ids de variantes con aviso activo) solo si existe la cookie `account_hint`; si está suscrito, el botón dice «Te avisaremos · Cancelar aviso» (`aria-pressed`). Sin sesión, la acción lleva a entrar y vuelve a la ficha. Funciona sin JavaScript.
- **D-7. En la cuenta (CA-6).** Sección «Avisos de reposición» en «Mi cuenta»: producto y variante (enlazados si la tienda los muestra), «Pendiente» o «Avisado el {fecha}», y «Cancelar» en los pendientes. La exportación (F-034 CA-7) incluye los avisos; borrar la cuenta los borra (cascada).

## Datos
Migración `restock_notices` (D-1). Plantilla de email nueva `restock` en `TEMPLATE_IDS`.

## Lógica de dominio (`src/domain/stock/restock.ts`)
- `restocked(antes, después)` → si hay que avisar (de 0 o menos a más de 0).
- `canSubscribe({ visible, kind, restockType, active, available })` → si el botón aparece y la acción se acepta.
Cobertura 100 %.

## Comprobación de la constitución
- I: la ficha sigue en caché; los anónimos no hacen peticiones extra (D-6).
- II: botón con nombre accesible y `aria-pressed`; axe en el E2E.
- III: textos y email en es, en, de.
- IV: el aviso se decide dentro de la transacción del stock; no cambia ninguna cantidad.
- VI: solo el email de la cuenta; se borra con ella; la exportación lo incluye.
- IX: Server Actions que funcionan sin JavaScript.

## Pruebas
- Unitarias: `restocked`, `canSubscribe`.
- Integración: suscribirse (y no a un pack, a un producto limitado o con stock), una sola suscripción activa, alta de lote → un email por suscriptor y suscripción avisada, segunda alta → ningún email más, ajuste positivo desde 0 → aviso, lote ya caducado → sin aviso, cancelar, borrar la cuenta.
- E2E: entrar → variante agotada → «Avísame» → la cuenta lo muestra pendiente → alta de lote en el panel → email capturado en el panel de emails → la cuenta lo muestra avisado. axe.

## Riesgos
| Riesgo | Mitigación |
|---|---|
| Avisar dos veces | Se decide y se marca en la misma transacción que el stock; clave de email única |
| Avisar sin stock real (la transacción falla) | El email se encola en esa transacción: si falla, no hay email |
| Romper la caché de la ficha | Isla cliente con su propia petición, solo con `account_hint` |
| Choque con la sesión de pagos | Solo se tocan `receiveLot` y `adjustLot`; `consume` (ventas) no cambia |
