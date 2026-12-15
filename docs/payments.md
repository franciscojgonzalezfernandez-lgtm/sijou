# Pagos con Stripe (F-032, F-033)

La tienda cobra con **Stripe Checkout integrado**: el formulario de pago es de Stripe y se muestra dentro de nuestra página `/checkout`. Los datos de la tarjeta nunca pasan por nuestro servidor.

## Cómo funciona
1. En el carrito, «Pagar» envía un formulario al servidor. El servidor **vuelve a leer todo** (precios, promociones, stock, país, packaging y reglas de envío). Si algo ha cambiado, el cliente vuelve al carrito con un aviso.
2. Si todo coincide, el servidor abre una sesión de Stripe en CHF con sus propios importes y lleva al cliente a `/checkout`.
3. Al terminar, Stripe devuelve al cliente a `/api/checkout/return`, que comprueba la sesión: con el pago hecho, vacía el carrito y enseña la confirmación; si no, vuelve al carrito, intacto.
4. Stripe avisa al servidor del pago con un webhook (`/api/webhooks/stripe`, F-033), que crea el pedido y descuenta el stock.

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
Se activan en el panel de Stripe (Configuración → Métodos de pago), no en el código. En el *sandbox* están activos tarjeta, Apple Pay, Google Pay y TWINT; el resto (Klarna, Link, WeChat Pay…) está apagado a propósito. TWINT solo aparece con CHF, dirección en Suiza e importes de hasta 5000 CHF.

## Webhook
Producción tiene un destino de eventos en Stripe que apunta a `https://<dominio>/api/webhooks/stripe`, con los eventos `checkout.session.completed`, `checkout.session.async_payment_succeeded` y `checkout.session.async_payment_failed`, y la misma versión de la API que el código (`STRIPE_API_VERSION` en `src/lib/stripe.ts`).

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
