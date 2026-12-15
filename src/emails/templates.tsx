import { Button, Heading, Text } from "@react-email/components";
import { createTranslator } from "next-intl";
import type { ReactElement } from "react";

import { SUBJECTS, type Subject } from "@/domain/contact/form";
import type { TemplateId } from "@/domain/email/outbox";
import type { Settings } from "@/domain/settings/settings";
import type { Locale } from "@/i18n/locales";
import de from "../../messages/de.json";
import en from "../../messages/en.json";
import es from "../../messages/es.json";

import { COLORS, EmailLayout, heading, paragraph } from "./layout";

const MESSAGES = { es, en, de } as const;

export interface ComposedEmail {
  subject: string;
  element: ReactElement;
}

export interface TemplateContext {
  locale: Locale;
  settings: Pick<Settings, "storeName" | "contactEmail" | "impressumAddress">;
  data: Record<string, unknown>;
}

function translator(locale: Locale) {
  return createTranslator({ locale, messages: MESSAGES[locale], namespace: "Email" });
}

function layoutTexts(locale: Locale, settings: TemplateContext["settings"]) {
  const t = translator(locale);
  return {
    brand: t("brand"),
    footerWhy: t("footerWhy", { store: settings.storeName }),
    footerContact: settings.contactEmail
      ? t("footerContact", { email: settings.contactEmail })
      : t("footerReply"),
  };
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
};

/** D-10: checks the domain and each language. */
function testEmail({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const subject = t("testSubject", { store: settings.storeName });
  const date = new Date(typeof data.requestedAt === "string" ? data.requestedAt : Date.now());
  return {
    subject,
    element: (
      <EmailLayout
        lang={locale}
        title={subject}
        preview={t("testBody")}
        texts={layoutTexts(locale, settings)}
        address={settings.impressumAddress}
      >
        <Heading as="h1" style={heading}>
          {t("testHeading")}
        </Heading>
        <Text style={paragraph}>{t("testBody")}</Text>
        <Text style={paragraph}>
          {t("testSentAt", { date: new Intl.DateTimeFormat(locale, DATE_FORMAT).format(date) })}
        </Text>
      </EmailLayout>
    ),
  };
}

/**
 * D-6: Payload's password reset for the admin panel, in Spanish like the rest of the panel
 * (constitution VIII), so its texts live here and not in the shop's messages.
 */
function adminPasswordReset({ settings, data }: TemplateContext): ComposedEmail {
  const url = typeof data.url === "string" ? data.url : "";
  const subject = `Restablecer tu contraseña del panel de ${settings.storeName}`;
  return {
    subject,
    element: (
      <EmailLayout
        lang="es"
        title={subject}
        preview="Enlace para elegir una contraseña nueva."
        texts={{
          brand: "Sijôu",
          footerWhy: `Recibes este email porque alguien pidió restablecer la contraseña de tu cuenta del panel de ${settings.storeName}.`,
          footerContact: "Si no lo pediste tú, ignora este email: tu contraseña no cambia.",
        }}
        address={null}
      >
        <Heading as="h1" style={heading}>
          Elige una contraseña nueva
        </Heading>
        <Text style={paragraph}>
          Pulsa el botón para elegir una contraseña nueva. El enlace caduca en una hora.
        </Text>
        <Button
          href={url}
          style={{
            backgroundColor: COLORS.brand,
            color: "#FFFFFF",
            fontSize: "16px",
            padding: "12px 20px",
            borderRadius: "4px",
            textDecoration: "none",
          }}
        >
          Elegir contraseña nueva
        </Button>
        <Text style={{ ...paragraph, marginTop: "24px" }}>
          Si el botón no funciona, copia esta dirección en el navegador: {url}
        </Text>
      </EmailLayout>
    ),
  };
}

/** What the order emails are composed from: a snapshot saved when the order is created (F-033). */
export interface OrderEmailData {
  number: string;
  cancelled: boolean;
  lines: { name: string; quantity: number; amount: number; refunded: boolean }[];
  /** Rappen. */
  subtotal: number;
  discount: number;
  packaging: number;
  shipping: number;
  total: number;
  refunded: number;
  shippingName: string;
  address: string[];
  email: string;
}

const REGION: Record<Locale, string> = { en: "en-CH", de: "de-CH", es: "es-CH" };
const chf = (rappen: number, locale: Locale) =>
  new Intl.NumberFormat(REGION[locale], { style: "currency", currency: "CHF" }).format(
    rappen / 100,
  );

/** Stored JSON is not trusted to have its shape: anything missing becomes empty. */
function orderData(data: Record<string, unknown>): OrderEmailData {
  const number = (key: string) => (typeof data[key] === "number" ? data[key] : 0);
  const string = (key: string) => (typeof data[key] === "string" ? data[key] : "");
  const lines = Array.isArray(data.lines) ? (data.lines as OrderEmailData["lines"]) : [];
  return {
    number: string("number"),
    cancelled: data.cancelled === true,
    lines: lines.filter((line) => typeof line === "object" && line !== null),
    subtotal: number("subtotal"),
    discount: number("discount"),
    packaging: number("packaging"),
    shipping: number("shipping"),
    total: number("total"),
    refunded: number("refunded"),
    shippingName: string("shippingName"),
    address: Array.isArray(data.address) ? data.address.map(String) : [],
    email: string("email"),
  };
}

const row = { ...paragraph, margin: "0 0 6px" };
const strong = { ...row, fontWeight: 600 };

function OrderLines({
  order,
  locale,
  labels,
}: {
  order: OrderEmailData;
  locale: Locale;
  labels: {
    refunded: string;
    subtotal: string;
    discount: string;
    packaging: string;
    shipping: string;
    free: string;
    total: string;
    refundedTotal: string;
  };
}) {
  return (
    <>
      {order.lines.map((line, index) => (
        <Text key={index} style={row}>
          {line.quantity} × {line.name} · {chf(line.amount, locale)}
          {line.refunded ? ` · ${labels.refunded}` : ""}
        </Text>
      ))}
      <Text style={{ ...row, marginTop: "16px" }}>
        {labels.subtotal}: {chf(order.subtotal, locale)}
      </Text>
      {order.discount > 0 && (
        <Text style={row}>
          {labels.discount}: −{chf(order.discount, locale)}
        </Text>
      )}
      {order.packaging > 0 && (
        <Text style={row}>
          {labels.packaging}: {chf(order.packaging, locale)}
        </Text>
      )}
      <Text style={row}>
        {labels.shipping}: {order.shipping === 0 ? labels.free : chf(order.shipping, locale)}
      </Text>
      <Text style={strong}>
        {labels.total}: {chf(order.total, locale)}
      </Text>
      {order.refunded > 0 && (
        <Text style={strong}>
          {labels.refundedTotal}: {chf(order.refunded, locale)}
        </Text>
      )}
    </>
  );
}

/** F-033 CA-5, CA-6: the customer's confirmation, with what ran out of stock and was refunded. */
function orderConfirmation({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const order = orderData(data);
  const subject = order.cancelled
    ? t("orderCancelledSubject", { number: order.number })
    : t("orderSubject", { number: order.number, store: settings.storeName });
  const intro = order.cancelled
    ? t("orderCancelledIntro", { amount: chf(order.refunded, locale) })
    : t("orderIntro");
  return {
    subject,
    element: (
      <EmailLayout
        lang={locale}
        title={subject}
        preview={intro}
        texts={layoutTexts(locale, settings)}
        address={settings.impressumAddress}
      >
        <Heading as="h1" style={heading}>
          {order.cancelled ? t("orderCancelledHeading") : t("orderHeading")}
        </Heading>
        <Text style={paragraph}>{t("orderNumber", { number: order.number })}</Text>
        <Text style={paragraph}>{intro}</Text>
        {!order.cancelled && order.refunded > 0 && (
          <Text style={paragraph}>
            {t("orderShortage", { amount: chf(order.refunded, locale) })}
          </Text>
        )}
        <OrderLines
          order={order}
          locale={locale}
          labels={{
            refunded: t("orderLineRefunded"),
            subtotal: t("orderSubtotal"),
            discount: t("orderDiscount"),
            packaging: t("orderPackaging"),
            shipping: t("orderShipping"),
            free: t("orderFree"),
            total: t("orderTotal"),
            refundedTotal: t("orderRefundedTotal"),
          }}
        />
        {!order.cancelled && (
          <>
            <Text style={{ ...strong, marginTop: "24px" }}>{t("orderShipTo")}</Text>
            <Text style={row}>{order.shippingName}</Text>
            {order.address.map((line, index) => (
              <Text key={index} style={row}>
                {line}
              </Text>
            ))}
          </>
        )}
      </EmailLayout>
    ),
  };
}

/** F-033 CA-6: the shop's notice of a new order, in Spanish like the panel (constitution VIII). */
function orderNewAdmin({ settings, data }: TemplateContext): ComposedEmail {
  const order = orderData(data);
  const subject = order.cancelled
    ? `Pedido ${order.number} cancelado: sin stock, reembolsado`
    : `Pedido nuevo ${order.number} · ${chf(order.total, "es")}`;
  return {
    subject,
    element: (
      <EmailLayout
        lang="es"
        title={subject}
        preview={`${order.shippingName} · ${order.email}`}
        texts={{
          brand: "Sijôu",
          footerWhy: `Recibes este email porque eres la dirección de avisos de ${settings.storeName}.`,
          footerContact: "El pedido completo está en el panel, en Ventas → Pedidos.",
        }}
        address={null}
      >
        <Heading as="h1" style={heading}>
          {order.cancelled ? "Pedido cancelado por falta de stock" : "Pedido nuevo"}
        </Heading>
        <Text style={paragraph}>
          {order.number} · {order.shippingName} · {order.email}
        </Text>
        {order.refunded > 0 && (
          <Text style={paragraph}>
            Faltaba stock: se han devuelto {chf(order.refunded, "es")} al cliente por Stripe.
          </Text>
        )}
        <OrderLines
          order={order}
          locale="es"
          labels={{
            refunded: "sin stock, reembolsada",
            subtotal: "Subtotal",
            discount: "Descuentos",
            packaging: "Packaging",
            shipping: "Envío",
            free: "gratis",
            total: "Total cobrado",
            refundedTotal: "Reembolsado",
          }}
        />
        {!order.cancelled && (
          <>
            <Text style={{ ...strong, marginTop: "24px" }}>Enviar a</Text>
            <Text style={row}>{order.shippingName}</Text>
            {order.address.map((line, index) => (
              <Text key={index} style={row}>
                {line}
              </Text>
            ))}
          </>
        )}
      </EmailLayout>
    ),
  };
}

const str = (value: unknown) => (typeof value === "string" ? value : "");
const pre = { ...paragraph, whiteSpace: "pre-line" as const };

/** F-052 CA-4: what a customer wrote, for the shop. In Spanish, like the panel. */
function contactMessage({ settings, data }: TemplateContext): ComposedEmail {
  const t = createTranslator({ locale: "es", messages: es, namespace: "Contact" });
  const subjectKey = str(data.subject);
  const topic = SUBJECTS.includes(subjectKey as Subject)
    ? t(`subjects.${subjectKey as Subject}`)
    : "";
  const subject = `Consulta desde la web: ${topic} · ${str(data.name)}`;
  const language = { es: "español", en: "inglés", de: "alemán" }[str(data.locale) as Locale] ?? "";
  return {
    subject,
    element: (
      <EmailLayout
        lang="es"
        title={subject}
        preview={str(data.message).slice(0, 120)}
        texts={{
          brand: "Sijôu",
          footerWhy: `Este mensaje llegó desde el formulario de contacto de ${settings.storeName}.`,
          footerContact: "Pulsa «Responder» para contestar directamente al cliente.",
        }}
        address={null}
      >
        <Heading as="h1" style={heading}>
          {topic}
        </Heading>
        <Text style={paragraph}>
          De: {str(data.name)} ({str(data.email)})
          <br />
          Idioma: {language}
          {str(data.order) && (
            <>
              <br />
              Pedido: {str(data.order)}
            </>
          )}
        </Text>
        <Text style={pre}>{str(data.message)}</Text>
      </EmailLayout>
    ),
  };
}

/**
 * F-052 CA-4: the customer's acknowledgement, in their language. It never repeats what was
 * written, not even the name: anyone can type any address in the form, and the shop must not
 * relay their text.
 */
function contactReceived({ locale, settings }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const subject = t("contactSubject", { store: settings.storeName });
  return {
    subject,
    element: (
      <EmailLayout
        lang={locale}
        title={subject}
        preview={t("contactBody")}
        texts={layoutTexts(locale, settings)}
        address={settings.impressumAddress}
      >
        <Heading as="h1" style={heading}>
          {t("contactHeading")}
        </Heading>
        <Text style={paragraph}>{t("contactBody")}</Text>
      </EmailLayout>
    ),
  };
}

export const TEMPLATES: Record<TemplateId, (context: TemplateContext) => ComposedEmail> = {
  test: testEmail,
  "admin-password-reset": adminPasswordReset,
  "contact-message": contactMessage,
  "contact-received": contactReceived,
  "order-confirmation": orderConfirmation,
  "order-new-admin": orderNewAdmin,
};
