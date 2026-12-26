# Pagos con Stripe (F-032, F-033)

La tienda cobra con **Stripe Checkout integrado**: el formulario de pago es de Stripe y se muestra dentro de nuestra página `/checkout`. Los datos de la tarjeta nunca pasan por nuestro servidor.

## Cómo funciona
1. En el carrito, «Pagar» envía un formulario al servidor. El servidor **vuelve a leer todo** (precios, promociones, stock, país, packaging y reglas de envío). Si algo ha cambiado, el cliente vuelve al carrito con un aviso.
2. Si todo coincide, el servidor abre una sesión de Stripe en CHF con sus propios importes y lleva al cliente a `/checkout`.
3. Al terminar, Stripe devuelve al cliente a `/api/checkout/return`, que comprueba la sesión: con el pago hecho, vacía el carrito (el del navegador y, con sesión, el guardado en la cuenta) y enseña la confirmación; si no, vuelve al carrito, intacto.
4. Stripe avisa al servidor del pago con un webhook (`/api/webhooks/stripe`, F-033), que crea el pedido y descuenta el stock.

## Del pago al pedido (F-033)
El pedido lo crea **el webhook**, nunca la página de confirmación. Cuando Stripe avisa de un pago:

1. Se comprueba la firma del aviso. Sin firma válida: 400 y no se lee nada.
2. En **una sola transacción**: se apunta el evento (el mismo evento dos veces no hace nada), se crea el pedido con su número (`SJ-2027-000123`), se descuenta el stock de cada línea (FEFO, packs incluidos) con sus movimientos, y se encolan los emails.
3. Si a una línea le falta stock (dos clientes pagaron la última unidad a la vez), esa línea se marca **reembolsada** y, después, se devuelve su importe por Stripe. Si no queda ningún producto, se devuelve todo (envío incluido) y el pedido nace **Cancelado**.
4. Si algo falla, no queda nada escrito, se responde 500 y Stripe lo reintenta (hasta 3 días). Cada fallo dispara la alerta `stripe-webhook` (ver [observability.md](./observability.md)).

Los pedidos se ven en el panel, en **Ventas → Pedidos** (solo lectura por ahora). Un pedido con «Reembolso pendiente» significa que Stripe no pudo devolver el dinero: hay que hacerlo a mano en el panel de Stripe.

El cliente ve «Estamos confirmando tu pago» hasta que el pedido existe; la página se recarga sola.

## Saldo a favor (F-045)
Un cliente con cuenta y saldo ve en el carrito la casilla «Usar mi saldo a favor», marcada. Al pagar:

1. El servidor calcula el saldo disponible (saldo menos lo **reservado** por otros pagos abiertos) y crea en Stripe un **cupón de un solo uso** por ese importe, que Stripe enseña como la línea «Saldo a favor». Con saldo, el envío va como una línea más para que el cupón también lo cubra.
2. El saldo queda **reservado** mientras la sesión de Stripe puede pagarse (una hora más que la sesión; dos semanas si el método de pago es aplazado). Un ajuste manual negativo no puede tocar lo reservado.
3. El webhook **consume** el saldo en la misma transacción que crea el pedido (movimiento «Uso en compra»). Un pago aplazado que falla suelta la reserva y no gasta nada.
4. Si el saldo cubre todo, Stripe cobra 0 CHF: solo pide la dirección y el pedido se confirma igual. Si no lo cubre, el saldo se queda donde Stripe aún puede cobrar el resto (mínimo 0,50 CHF).
5. Si a un pedido pagado en parte con saldo le falta stock, se devuelve primero a la tarjeta lo que pagó la tarjeta, y el resto vuelve como saldo («Devolución de uso»).

El pedido guarda el **total** y, aparte, lo **pagado con saldo a favor**: Stripe cobró la diferencia.

**Paso manual:** la clave restringida de Stripe necesita permiso de **escritura en Cupones** (Coupons), además de Checkout Sessions. Sin él, un cliente con saldo no puede pagar (vuelve al carrito con «pago no disponible») y llega la alerta de Sentry; quien no tiene saldo no se entera.

## Variables
| Variable | Qué es | Secreta |
|---|---|---|
| `STRIPE_SECRET_KEY` | Clave del servidor. Mejor una clave restringida (`rk_…`). | Sí |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Clave pública, para Stripe.js. | No |
| `STRIPE_WEBHOOK_SECRET` | Firma del webhook de ese entorno. | Sí |
| `PAYMENTS` | Interruptor: solo con `on` se puede pagar. | No |

«Pagar» solo funciona con **las cuatro**. Si falta alguna, el botón sigue desactivado («El pago estará disponible pronto») y nada falla.

Protecciones al arrancar (la aplicación no arranca si no se cumplen):
- Una clave **real** (`*_live_*`) solo se acepta en producción (`VERCEL_ENV=production`).
- Las dos claves tienen que ser del mismo modo (las dos de prueba o las dos reales).

Con claves de prueba, la página de pago enseña el aviso «Modo de prueba: no se hace ningún cargo».

## Entornos
| Entorno | Cuenta de Stripe |
|---|---|
| Local, CI y previews | Entorno de pruebas (*sandbox*) «Entorno de prueba de Sijôu» |
| Producción hasta el lanzamiento | El mismo *sandbox* (plan D-1) |
| Producción desde el lanzamiento (F-072) | Cuenta real, con TWINT |

Mientras local, CI y producción compartan el mismo *sandbox*, cada sesión de pago lleva en sus metadatos el dominio que la creó (`site`), y cada entorno ignora las sesiones de los demás.

## Guardar las claves
Las claves se copian del panel de Stripe (Desarrolladores → Claves de API) y se guardan con:

```sh
sh scripts/stripe-keys.sh test   # sandbox: .env.local, GitHub Actions y Vercel (Production y Preview)
sh scripts/stripe-keys.sh live   # reales: solo Vercel Production (lanzamiento)
```

El script pide las claves sin mostrarlas y no las escribe en el repositorio. Producción lee las claves nuevas en su siguiente despliegue.

## Métodos de pago
Se activan en el panel de Stripe (Configuración → Métodos de pago), no en el código. En el *sandbox* están activos todos los que Stripe ofrece a la cuenta (decisión del 15-12-2026): Stripe enseña a cada cliente solo los que valen para su país, moneda e importe. Los de pago aplazado (adeudo SEPA, transferencia…) crean el pedido cuando llega el dinero (`checkout.session.async_payment_succeeded`), no al terminar el formulario. Al pasar a producción hay que repetir la activación en la cuenta real (F-072). TWINT solo aparece con CHF, dirección en Suiza e importes de hasta 5000 CHF.

## Reembolsos (F-043)
Se hacen desde la ficha del pedido en el panel, sección «Reembolsos»: líneas y unidades, el envío si se quiere, el importe (se propone lo que valen las unidades elegidas y se puede bajar) y, por línea, «Devolver al stock» en el lote de donde salió o en otro de la misma variante. El panel llama a Stripe con una clave de idempotencia que nace con el formulario: dos clics son un solo reembolso. Si Stripe lo rechaza no se guarda nada y el panel enseña el error. El cliente recibe un email con el importe y el plazo (5 a 10 días hábiles).

Un reembolso hecho directamente en el panel de Stripe llega por el evento `charge.refunded` y se apunta en el pedido, sin líneas. **Paso manual:** hay que añadir `charge.refunded` al destino de eventos, en el *sandbox* y en producción (Developers → Webhooks → el destino → «Eventos que se envían»). La clave restringida necesita permiso de escritura en *Refunds* y de lectura en *Checkout Sessions*, *PaymentIntents* y *Charges*.

**Reserva vencida que cancela el cliente (F-061).** Desde el enlace de su email o desde su cuenta, el cliente cancela y la línea se reembolsa entera en el momento, con las mismas reglas: el dinero a su medio de pago y el saldo a su saldo. Si era lo último que quedaba del pedido, también se devuelven el envío y el packaging. Si Stripe lo rechaza, no se guarda nada, la reserva sigue esperando y llega una alerta (`reservation-cancel`) a Sentry.

Si al crear un pedido Stripe no pudo devolver las líneas sin stock (F-033), el pedido queda con «Reembolso pendiente» y la sección «Reembolsos» ofrece «Repetir el reembolso», con la misma clave: nunca se devuelve dos veces.

## Webhook
Producción tiene un destino de eventos en Stripe que apunta a `https://<dominio>/api/webhooks/stripe`, con los eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` y `charge.refunded` (F-043), y la misma versión de la API que el código (`STRIPE_API_VERSION` en `src/lib/stripe.ts`).

En local:

```sh
stripe listen --forward-to localhost:3100/api/webhooks/stripe
```

`stripe listen --print-secret` da el valor de `STRIPE_WEBHOOK_SECRET` para `.env.local`.

## Tarjetas de prueba
- `4242 4242 4242 4242`: pago correcto. Cualquier fecha futura y cualquier CVC.
- `4000 0000 0000 9995`: fondos insuficientes.
- `4000 0025 0000 3155`: pide autenticación 3D Secure.

## Paso a real (F-072)
1. Activar la cuenta en Stripe con los datos del negocio (N-02) y activar TWINT.
2. Crear en la cuenta real una clave restringida y el destino de eventos del webhook.
3. `sh scripts/stripe-keys.sh live` y guardar el secreto del webhook real en `STRIPE_WEBHOOK_SECRET` de Production.
4. Redesplegar y hacer una compra real con reembolso (F-072, prueba de humo).
5. Borrar de producción los pedidos de prueba (F-033 D-8).
