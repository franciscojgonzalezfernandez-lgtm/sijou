# F-031 — Plan técnico

| Campo | Valor |
|---|---|
| Estado | Implementado (05-12-2026, PR #81) |
| Spec | [spec.md](./spec.md) (aprobada el 23-11-2026; los valores siguen pendientes de N-08 / TA-01) |
| Rama | `feat/F-031-reglas-envio` |

## Resumen técnico
Las reglas de envío son **datos del panel**, no código: una sección **Envíos** (un global de Payload, `shipping`) con las zonas, sus países y su tarifa fija, el umbral de envío gratis (general y por zona) y la lista de países bloqueados. Por eso la duda TA-01 (qué países, qué tarifas, qué umbral) **no bloquea el desarrollo**: la clienta rellena los valores reales en el panel cuando los tenga (N-08), y hasta entonces se trabaja con valores de demostración.

El cálculo es **una función pura** (CA-8) en `src/domain/shipping/`: dados el país, el subtotal y las reglas, devuelve si se puede enviar, la tarifa, lo que se cobra y lo que falta para el envío gratis. El servidor (`src/lib/shipping.ts`) lee las reglas con caché y ofrece lo que necesitan las features de compra: la lista de países del selector, el presupuesto de envío y la lista de países para Stripe.

Igual que en F-016 (D-1), **la parte que ve el cliente se conecta en las features de compra**: el carrito aún es una página vacía. F-031 entrega el panel, las reglas, el cálculo y las funciones del servidor, probados con unitarias, integración y E2E del panel. El selector de país y el coste en el carrito se hacen y se prueban en F-030 (CA-4); la dirección limitada a los países con envío en F-032 (CA-4); el envío gratis a cargo de la tienda en F-060 (CA-5) y F-044 (CA-6). Ver D-1.

## Modelo de datos

### Global `shipping` («Envíos», grupo **Ventas**)
| Campo | Tipo | Reglas |
|---|---|---|
| `zones` | array («Zonas») | Al menos una: la de Suiza (CA-7). |
| `zones.name` | text, obligatorio | Nombre interno de la zona («Suiza», «Unión Europea»). Solo lo ve la administradora: no se traduce. |
| `zones.countries` | text `hasMany`, obligatorio | Códigos ISO 3166-1 alfa-2 (`CH`, `DE`…). Se eligen con el componente `CountryPicker` (abajo). Un país, como mucho en una zona (CA-2). |
| `zones.rate` | number (CHF), obligatorio | ≥ 0, 2 decimales como máximo (`isValidAmount` de F-018). 0 = envío siempre gratis a esa zona. |
| `zones.freeShippingThreshold` | number (CHF), opcional | Umbral propio de la zona. Vacío = se usa el general (CA-3, D-4). |
| `freeShippingThreshold` | number (CHF), opcional | Umbral general. Vacío = sin envío gratis (F-018 D-3). **Se traslada desde `settings`** (D-2). |
| `blockedCountries` | text `hasMany` | Países a los que no se envía aunque estén en una zona (CA-4, D-3). Suiza no se puede bloquear (CA-7). |
| `demoKey` | text, oculto | Lo pone `pnpm demo` (F-008) para saber que los valores son de demostración (D-6). |

- **Por qué un global y no una colección:** las reglas se leen y se validan siempre juntas (un país en una sola zona, Suiza obligatoria), son pocas filas y van a una sola pantalla. Un global las guarda y las valida en un único `save`, con una sola etiqueta de caché y un solo registro de auditoría.
- **Por qué `text hasMany` y no `select hasMany`:** un `select` con los ~250 países crea un enum de Postgres enorme, que habría que migrar si cambia la norma ISO. Los códigos se validan en el dominio (`isCountryCode`) y en el servidor.
- **Acceso:** leer y editar, solo administradores (`req.user`), como `settings`. La tienda lo lee en el servidor con la Local API.
- **Auditoría:** `auditGlobalHooks({ entity: "shipping", label: "Envíos" })`; `shipping` se añade a `AUDITED_ENTITIES`.
- **Caché:** `afterChange` invalida la etiqueta `SHIPPING_TAG` (`revalidateTag(…, { expire: 0 })`, como `settings`).
- **Migración** `add_shipping`: tablas del global (`shipping`, `shipping_zones`, `shipping_texts` para los `hasMany`), copia el valor de `settings.free_shipping_threshold` a `shipping.free_shipping_threshold` y borra la columna de `settings`.

### Configuración (`settings`, F-018)
- Se quita la pestaña **Envíos** y el campo `freeShippingThreshold`, que pasa al global `shipping` (D-2). `Settings` y `resolveSettings` pierden el campo; sus pruebas se ajustan. Ninguna feature lo leía todavía.

## Reglas (`src/domain/shipping/`, 100 % de ramas)

### `countries.ts`
- `COUNTRY_CODES`: la lista ISO 3166-1 alfa-2 (datos, no textos visibles). `isCountryCode(value)`.
- `HOME_COUNTRY = "CH"`.
- `countryName(code, locale)`: `Intl.DisplayNames(locale, { type: "region" })`. Los nombres salen de los datos ICU del runtime, en es/en/de, sin textos en el código (constitución III).
- `sortCountries(codes, locale)`: Suiza primero y el resto por nombre con `Intl.Collator(locale)` (D-5).

### `shipping.ts`
- **`resolveShippingRules(raw)`** → `ShippingRules`: zonas con importes en céntimos (`toRappen`), umbrales en céntimos o `null`, bloqueados como `Set`. Descarta en silencio una zona sin tarifa válida (sus países quedan sin envío) y los códigos desconocidos: la tienda nunca falla por un dato roto, y el panel no deja guardarlo.
- **`shippingRulesErrors(raw)`** → lista de mensajes en español para el panel, vacía si todo es válido:
  - un código que no es ISO 3166-1;
  - un país en dos zonas: «Alemania está en dos zonas: Unión Europea y Europa» (CA-2);
  - Suiza en ninguna zona, o bloqueada (CA-7);
  - una zona sin países;
  - dos zonas con el mismo nombre.
- **`zoneOf(country, rules)`** → la zona, o `null` si el país está bloqueado o no está en ninguna (CA-4).
- **`shippableCountries(rules)`** → los códigos con envío (para el selector y para Stripe).
- **`quoteShipping(country, subtotal, rules, { paidBy = "customer" })`** →
  - `{ kind: "unavailable" }` si el país no tiene envío (CA-4);
  - `{ kind: "quote", zone, rate, charged, threshold, remaining }`, todo en céntimos:
    - `rate`: la tarifa fija de la zona (CA-2);
    - `threshold`: el de la zona, o el general, o `null` (CA-3, D-4);
    - `charged`: 0 si `subtotal ≥ threshold` (D-3) o si `paidBy = "store"`; si no, `rate`;
    - `remaining`: lo que falta para el envío gratis, o `null` si ya es gratis o no hay umbral (lo muestra F-030 CA-4).
  - `paidBy: "store"` es lo que usarán el segundo envío de una reserva (F-060, CA-5) y el envío de una sustitución (F-044, CA-6): no se cobra al cliente, y el pedido guarda `rate` como coste de la tienda.
- **`resolveCountry(chosen, rules)`** → `{ kind: "none" }`, `{ kind: "ok", country }` o `{ kind: "removed" }` si el país del carrito se ha bloqueado o ha salido de todas las zonas: el carrito pide otro (caso límite). Mismo patrón que `resolvePackaging` (F-016).

**Subtotal (D-3):** lo que el cliente paga por los productos, **después** de promociones y códigos de descuento, **sin** packaging ni envío. Lo calcula quien llama (F-030, F-032); F-031 solo recibe el número.

## Servidor (`src/lib/shipping.ts`)
- **`getShippingRules()`** (`"use cache"`, `cacheTag(SHIPPING_TAG)`, `cacheLife("max")`): lee el global y devuelve `resolveShippingRules(raw)`.
- **`shippingCountries(locale)`**: `shippableCountries` + `sortCountries`, con nombre localizado. Para el `<select>` del carrito (F-030).
- **`quoteFor(country, subtotal, options?)`**: `getShippingRules()` + `quoteShipping`. Para el resumen del carrito (F-030) y la revalidación del checkout (F-032 CA-1).
- **`readShippingRules(payload)`**: la misma lectura **sin caché**, para crear la sesión de Stripe y para el webhook (F-032, F-033), igual que `offeredPackaging` en F-016.
- **Validación al guardar:** `beforeValidate`/`validate` del global llama a `shippingRulesErrors`; el primer error sale en el campo afectado y todos en el mensaje general. Como Payload puede perder el `data` del `ValidationError` de un global en producción (gotcha de F-024), el motivo va también en `label`.

## Panel
- Entrada **Envíos** en el grupo **Ventas**, junto a Promociones (CA-1). Una sola pantalla:
  1. **Zonas** (filas plegables con el nombre y el número de países en el título): nombre, países, tarifa, umbral propio.
  2. **Envío gratis a partir de (CHF)**: el umbral general.
  3. **Países bloqueados.**
- **`CountryPicker`** (`src/components/admin/CountryPicker.tsx`, solo panel): un `fieldset` con un campo de texto para filtrar y una lista de casillas nativas (nombre en español + código), como `CheckboxRelationship` (constitución II). Arriba, los países elegidos como etiquetas que se pueden quitar. Un país que ya está en otra zona aparece desactivado con el nombre de esa zona: así el error de CA-2 casi nunca llega al servidor. En «Países bloqueados», Suiza aparece desactivada con la explicación «Necesaria para TWINT» (CA-7).
- Descripciones de los campos: tarifa «Precio fijo por pedido, en CHF. 0 = gratis.»; umbral de zona «Vacío = se usa el general.»; bloqueados «No se envía a estos países aunque estén en una zona. Suiza no se puede bloquear: es necesaria para TWINT.»
- Valor inicial en una base de datos nueva: una zona «Suiza» con `CH` y sin tarifa. La administradora tiene que poner la tarifa para guardar. Mientras no haya tarifa, la tienda no ofrece ningún país (riesgo cubierto por D-6 y por el checklist de F-072).

## Datos de demostración (D-6)
`pnpm demo` (F-008) rellena el global **solo si no hay ninguna zona con tarifa** (nunca pisa los valores reales) y pone `demoKey`:
- «Suiza y Liechtenstein»: `CH`, `LI`, 8,50 CHF;
- «Europa»: `DE`, `AT`, `FR`, `IT`, `ES`, `NL`, `BE`, `LU`, 19,00 CHF, umbral propio 150 CHF;
- umbral general 80 CHF; bloqueado: ninguno.

Los importes son inventados, solo para ver el comportamiento; el panel los presenta como de demostración (descripción del global mientras `demoKey` exista). Guardar desde el panel borra `demoKey` (los valores pasan a ser de la clienta). `pnpm demo --remove` deja el global como en una base de datos nueva **solo si `demoKey` sigue puesto**. Nuevo estado `shipping` en `missingStates`.

## Componentes de interfaz
- **Tienda:** ninguno en esta feature (D-1). F-030 pintará un `<select>` nativo con `shippingCountries(locale)` dentro del formulario del carrito (Server Action, sin JavaScript propio) y las líneas «Envío» y «Te faltan X CHF para el envío gratis» con mensajes de next-intl.
- **Panel:** `CountryPicker` (isla de cliente, solo panel: no cuenta para el presupuesto de JavaScript de la tienda).

## Dependencias nuevas
Ninguna. Los nombres de los países salen de `Intl.DisplayNames` (Node y los navegadores ya traen los datos ICU completos).

## Decisiones (aprobadas el 05-12-2026)
- **D-1 (propuesta: la parte del cliente se conecta en las features de compra):** el carrito (F-030) aún es una página vacía. F-031 entrega el panel, las reglas, el cálculo y las funciones del servidor; el E2E de la spec («crear una zona → el carrito muestra la tarifa → umbral → bloquear un país → desaparece del selector») se completa en **F-030**, que ya lo pide en su E2E («cambiar de país (cambia el envío)»). En F-031 la parte de la tienda se prueba con integración contra Postgres (`shippingCountries`, `quoteFor`). *Alternativa:* hacer F-030 primero y F-031 después, con el selector incluido.
- **D-2 (propuesta: el umbral general pasa de Configuración a Envíos):** CA-1 pide una sola sección con zonas, tarifas, umbral y países bloqueados. Hoy el umbral general vive en la pestaña Envíos de Configuración (F-018) y nadie lo lee todavía. La migración copia el valor guardado. *Alternativa:* dejarlo en Configuración y enlazarlo desde Envíos (dos pantallas para un mismo tema).
- **D-3 (propuesta: «supera» = igual o mayor; el subtotal es lo que se paga por los productos):** con un umbral de 80 CHF, un carrito de 80,00 CHF ya tiene envío gratis, como dice la etiqueta «Envío gratis a partir de» de F-018. El subtotal es el de los productos **después** de promociones y códigos de descuento, **sin** packaging ni envío: el cliente no alcanza el envío gratis sumando una caja de regalo. *Alternativa:* estrictamente mayor, o contar el subtotal antes de descuentos.
- **D-4 (propuesta: el umbral de la zona sustituye al general):** si la zona tiene umbral propio, se usa ese; si no, el general; si tampoco hay general, no hay envío gratis. *Limitación:* una zona no puede decir «aquí nunca gratis» si hay umbral general. Si la clienta lo necesita, se añade una casilla «Sin envío gratis» a la zona (no lo pide la spec).
- **D-5 (propuesta: Suiza primero en el selector):** el resto de países, por orden alfabético en el idioma activo. Casi todos los pedidos serán de Suiza. *Alternativa:* todo en orden alfabético.
- **D-6 (propuesta: valores de demostración mientras llega N-08):** los de la sección «Datos de demostración», inventados y marcados como tales. Sin ellos el carrito de F-030 no podría ofrecer ningún país en producción hasta que la clienta decida las tarifas. F-072 (CA-8 y la lista de lanzamiento) comprueba que los valores ya son los suyos (`demoKey` vacío). *Alternativa:* dejar la sección vacía hasta N-08 y probar F-030 solo en local.
- **D-7 (propuesta: un país bloqueado gana a su zona):** bloquear un país lo saca del selector aunque siga en una zona, así la clienta puede pausar un país (p. ej. una huelga de correos) sin perder su configuración. Ningún bloqueo afecta a Suiza (CA-7).

## Comprobación de la constitución
- [x] **I. Lighthouse:** no cambia ninguna plantilla pública. La lectura de reglas es solo servidor y con caché; F-030 la usará sin JavaScript nuevo.
- [x] **II. Accesibilidad:** `CountryPicker` con `fieldset`, `legend`, casillas nativas y un campo de filtro con etiqueta; los países desactivados explican por qué. axe en el E2E del panel.
- [x] **III. SEO e i18n:** sin URL pública nueva. Los nombres de los países salen de `Intl.DisplayNames` en es/en/de; los textos de la tienda («Envío», «Te faltan…») irán en los mensajes de next-intl de F-030. El panel está en español.
- [x] **IV. Integridad del dominio:** el coste de envío se calcula siempre en el servidor a partir de las reglas guardadas; el cliente solo envía un código de país, que se valida (`resolveCountry`). El checkout y el webhook leen las reglas sin caché. No se toca el stock ni el dinero.
- [x] **V. Pruebas:** unitarias al 100 % de ramas de `src/domain/shipping/`; integración y E2E abajo. El E2E de la tienda se completa en F-030 (D-1).
- [x] **VI. Seguridad y privacidad:** sin datos personales. El global solo lo leen y editan administradores; la validación corre en el servidor.
- [x] **VII. Simplicidad:** un global, sin tablas de zonas propias, sin dependencias. Tarifas fijas por zona, nada de peso ni tramos (fuera de alcance).

## Pruebas
- **Unitarias** (`src/domain/shipping/*.test.ts`, 100 % de ramas):
  - `quoteShipping`: tarifa de la zona (CA-2); umbral general y de zona, por debajo, **exacto** y por encima (CA-3, D-3, D-4); sin umbral; tarifa 0; `remaining`; país bloqueado, país sin zona, código desconocido (CA-4); `paidBy: "store"` cobra 0 y conserva `rate` (CA-5, CA-6).
  - `shippingRulesErrors`: país en dos zonas, Suiza sin zona, Suiza bloqueada, código inválido, zona vacía, nombres repetidos (CA-2, CA-4, CA-7).
  - `resolveShippingRules` con datos rotos; `zoneOf`; `shippableCountries` (bloqueado gana a la zona, D-7); `resolveCountry` (ninguno, válido, bloqueado después, CA-4 y caso límite); `sortCountries` (Suiza primero, orden en es/en/de, D-5).
- **Integración (Postgres real, `src/lib/shipping.integration.test.ts`):**
  - guardar el global con un país en dos zonas, con Suiza bloqueada o sin Suiza → rechazado con su mensaje (CA-2, CA-7);
  - guardar una zona → `shippingCountries("de")` la ofrece con nombres en alemán; bloquear un país → desaparece; `quoteFor` cambia sin reiniciar (la caché se invalida al guardar) (CA-1, CA-4);
  - la migración copia el umbral de `settings`;
  - `pnpm demo` no pisa unas reglas con tarifas reales, y `--remove` solo limpia las de demostración (D-6);
  - el guardado deja un registro de auditoría «Envíos».
- **E2E (móvil y escritorio, axe):** en el panel, abrir **Envíos**; crear la zona «Europa» con Alemania y Austria buscando en `CountryPicker`, tarifa 19 CHF y umbral 150 CHF, y guardar; en otra zona, Alemania aparece desactivada con «Europa»; intentar bloquear Suiza (desactivada) y quitar Suiza de su zona (error al guardar); bloquear Austria y guardar (CA-1, CA-2, CA-4, CA-7). El recorrido del carrito se hace en F-030 (D-1).

## Riesgos y alternativas
- **Producción sin tarifas hasta N-08:** con D-6 la tienda funciona con valores de demostración; F-072 bloquea el lanzamiento si `demoKey` sigue puesto. Sin D-6, el carrito de producción no ofrecería ningún país.
- **DAP o DDP (TA-01):** no cambia el cálculo (la tarifa es un importe fijo por zona). Sí cambia los textos legales (F-053, página «Envíos») y el aviso de aduanas del checkout (F-032). Se anota en la spec de F-032 al planificarla.
- **Países que Stripe no admite en `shipping_address_collection.allowed_countries`:** F-032 cruza `shippableCountries` con la lista de Stripe y avisa en el panel si alguno no se puede usar. Se anota en F-032.
- **Nombres de país distintos entre Node y el navegador:** solo se calculan en el servidor, así que la página siempre usa los de Node.
- **Liechtenstein:** comparte tarifas con Suiza en Swiss Post. Los datos de demostración la ponen en la zona de Suiza; la decisión real es de la clienta (N-08).

## Notas de la implementación
- **Reglas:** `src/domain/shipping/countries.ts` (`COUNTRY_CODES` con los 249 códigos, `normalizeCountry`, `countryName`, `sortCountries`) y `src/domain/shipping/shipping.ts` (`resolveShippingRules`, `zoneOf`, `shippableCountries`, `quoteShipping`, `resolveCountry`, `shippingRulesErrors`), al 100 % de ramas.
- **Global:** `src/globals/Shipping.ts`, grupo **Ventas**. La validación (`shippingRulesErrors`) corre en `beforeChange` y lanza un `ValidationError` con el motivo también en `label`. Guardar con un usuario (el panel o la API) borra `demoKey`.
- **Corrección sobre el plan (base de datos nueva):** la tarifa es obligatoria también en la base de datos, así que «una zona Suiza sin tarifa» solo existe como valor inicial del formulario del panel. En una base de datos nueva no hay ninguna zona guardada y la tienda no ofrece ningún país hasta que se guarde la sección (o corra `pnpm demo`). `pnpm demo --remove` vuelve a ese estado escribiendo directamente en la base de datos, porque sin zonas no se cumple CA-7.
- **Corrección sobre el plan (migración):** `20261205_190750_add_shipping` crea las tablas, copia el umbral de `settings` y borra la columna. Al deshacerla (`down`) el umbral vuelve a `settings`, pero el valor `shipping` del enum de la auditoría **se queda**: el registro es de solo inserción (F-018 CA-6) y sus filas de «Envíos» no se pueden borrar. La copia del umbral se probó a mano (subir, bajar y volver a subir) sobre una base de datos con umbral 80; no hay prueba automática, porque las migraciones ya han corrido cuando empiezan las pruebas de integración.
- **Panel:** `CountryPicker` (casillas nativas, filtro sin acentos ni mayúsculas, países elegidos como botones «Quitar …», contador en una región `aria-live`) y `ZoneRowLabel` («Europa · 2 países») en `src/components/admin/`.
- **Servidor:** `src/lib/shipping.ts`: `getShippingRules()` (con caché, etiqueta `shipping`), `readShippingRules(payload)` (sin caché, para F-032 y F-033), `shippingCountries(locale)` y `quoteFor(country, subtotal, { paidBy })`.
- **Demostración (D-6):** «Demo · Suiza y Liechtenstein» (CH, LI; 8,50 CHF), «Demo · Europa» (DE, AT, FR, IT, ES, NL, BE, LU; 19 CHF, gratis desde 150 CHF), umbral general 80 CHF. Estado nuevo `shipping` en `missingStates`.
- **Pruebas:** `src/domain/shipping/*.test.ts`, `src/lib/shipping.integration.test.ts` (validación, países y presupuesto según lo guardado, bloqueo, auditoría, demostración) y `e2e/shipping.spec.ts` (zona nueva con `CountryPicker`, países ocupados y Suiza bloqueados, Suiza no puede salir de todas las zonas, bloquear Austria). `e2e/settings-audit.spec.ts` ya no busca la pestaña Envíos de Configuración (D-2).
- **Pendiente en otras features:** el selector de país y las líneas «Envío» y «Te faltan…» en el carrito, con su E2E (F-030, D-1); la dirección limitada a `shippableCountries` cruzada con los países que admite Stripe y la revalidación con `readShippingRules` (F-032); el envío pagado por la tienda con `paidBy: "store"` (F-060, F-044); comprobar antes del lanzamiento que `demoKey` está vacío (F-072).
