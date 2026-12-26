import { Button, Column, Heading, Img, Link, Row, Text } from "@react-email/components";
import { createTranslator } from "next-intl";
import type { ReactElement, ReactNode } from "react";

import { SUBJECTS, type Subject } from "@/domain/contact/form";
import type { TemplateId } from "@/domain/email/outbox";
import type { EmailLine } from "@/domain/orders/lifecycle-emails";
import { expiryTimestamp, isDay } from "@/domain/stock/lots";
import { formatDate } from "@/i18n/formats";
import { EMAIL_IMAGE_SHOWN } from "@/domain/products/images";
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
  lines: {
    name: string;
    quantity: number;
    amount: number;
    refunded: boolean;
    /** F-041 CA-7: absolute URL of the product's first photo; absent in older emails. */
    image?: string | null;
    /** F-060 CA-13: `YYYY-MM-DD`, only on a line that waits for stock. */
    reservedUntil?: string;
    /** F-033 CA-5, F-060: where to reserve what ran out while it was being paid. */
    reserveUrl?: string;
  }[];
  /** F-060 CA-8: paid in advance, sent when its stock arrives. */
  reservation?: boolean;
  /** Rappen. */
  subtotal: number;
  discount: number;
  packaging: number;
  shipping: number;
  total: number;
  /** F-045: Rappen of the total paid with store credit; absent in older emails. */
  credit?: number;
  refunded: number;
  shippingName: string;
  address: string[];
  email: string;
  /** F-041 CA-3: the customer's «Mis pedidos» link; absent in emails queued before it. */
  myOrdersUrl?: string;
  /** F-041 CA-4: the order in the panel, for the shop's notice. */
  adminUrl?: string;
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
    reservation: data.reservation === true,
    lines: lines.filter((line) => typeof line === "object" && line !== null),
    subtotal: number("subtotal"),
    discount: number("discount"),
    packaging: number("packaging"),
    shipping: number("shipping"),
    total: number("total"),
    credit: number("credit"),
    refunded: number("refunded"),
    shippingName: string("shippingName"),
    address: Array.isArray(data.address) ? data.address.map(String) : [],
    email: string("email"),
    myOrdersUrl: webUrl(data.myOrdersUrl) ?? undefined,
    adminUrl: webUrl(data.adminUrl) ?? undefined,
  };
}

/** Stored links are only used when they are web addresses. */
function webUrl(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//.test(value) ? value : null;
}

const button = {
  backgroundColor: COLORS.brand,
  color: "#FFFFFF",
  fontSize: "16px",
  padding: "12px 20px",
  borderRadius: "4px",
  textDecoration: "none",
};

/**
 * F-041 CA-7: a line with the product's first photo beside it. The photo is decoration (its name
 * is the text next to it), so its alternative text is empty and a mail client that blocks images
 * shows no broken box. Without a photo the text takes the whole width.
 */
function PhotoLine({ image, children }: { image?: string | null; children: ReactNode }) {
  const photo = webUrl(image);
  if (!photo) return <Text style={row}>{children}</Text>;
  return (
    <Row style={{ margin: "0 0 10px" }}>
      <Column style={{ width: `${EMAIL_IMAGE_SHOWN + 12}px`, verticalAlign: "middle" }}>
        <Img
          src={photo}
          alt=""
          width={EMAIL_IMAGE_SHOWN}
          height={EMAIL_IMAGE_SHOWN}
          style={{ display: "block", borderRadius: "4px" }}
        />
      </Column>
      <Column style={{ verticalAlign: "middle" }}>
        <Text style={{ ...row, margin: 0 }}>{children}</Text>
      </Column>
    </Row>
  );
}

/** F-041 CA-3: the way to «Mis pedidos», as a button and as an address to copy. */
function MyOrdersLink({ url, label, hint }: { url?: string; label: string; hint: string }) {
  if (!url) return null;
  return (
    <>
      <Text style={{ ...paragraph, marginTop: "24px" }}>{hint}</Text>
      <Button href={url} style={button}>
        {label}
      </Button>
    </>
  );
}

const row = { ...paragraph, margin: "0 0 6px" };
const strong = { ...row, fontWeight: 600 };

function OrderLines({
  order,
  locale,
  labels,
  photos = false,
}: {
  order: OrderEmailData;
  locale: Locale;
  /** CA-7: the customer's emails show the photos; the shop's notice stays plain. */
  photos?: boolean;
  labels: {
    refunded: string;
    subtotal: string;
    discount: string;
    packaging: string;
    shipping: string;
    free: string;
    total: string;
    credit: string;
    refundedTotal: string;
    until: (date: string) => string;
  };
}) {
  return (
    <>
      {order.lines.map((line, index) => (
        <PhotoLine key={index} image={photos ? line.image : null}>
          {line.quantity} × {line.name} · {chf(line.amount, locale)}
          {line.refunded ? ` · ${labels.refunded}` : ""}
          {isDay(line.reservedUntil)
            ? ` · ${labels.until(
                formatDate(new Date(expiryTimestamp(line.reservedUntil)), locale),
              )}`
            : ""}
        </PhotoLine>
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
      {(order.credit ?? 0) > 0 && (
        <Text style={row}>
          {labels.credit}: {chf(order.credit ?? 0, locale)}
        </Text>
      )}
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
        {order.reservation && <Text style={paragraph}>{t("orderReservation")}</Text>}
        {!order.cancelled && order.refunded > 0 && (
          <Text style={paragraph}>
            {t("orderShortage", { amount: chf(order.refunded, locale) })}
          </Text>
        )}
        {order.lines.map((line, index) => {
          const url = webUrl(line.reserveUrl);
          return url ? (
            <Text key={index} style={paragraph}>
              {t("orderReserve", { name: line.name })}{" "}
              <Link href={url}>{t("orderReserveLink", { name: line.name })}</Link>
            </Text>
          ) : null;
        })}
        <OrderLines
          order={order}
          locale={locale}
          photos
          labels={{
            refunded: t("orderLineRefunded"),
            subtotal: t("orderSubtotal"),
            discount: t("orderDiscount"),
            packaging: t("orderPackaging"),
            shipping: t("orderShipping"),
            free: t("orderFree"),
            total: t("orderTotal"),
            credit: t("orderCredit"),
            refundedTotal: t("orderRefundedTotal"),
            until: (date) => t("orderReservedUntil", { date }),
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
        <MyOrdersLink url={order.myOrdersUrl} label={t("myOrdersLink")} hint={t("myOrdersHint")} />
      </EmailLayout>
    ),
  };
}

/** F-033 CA-6: the shop's notice of a new order, in Spanish like the panel (constitution VIII). */
function orderNewAdmin({ settings, data }: TemplateContext): ComposedEmail {
  const order = orderData(data);
  const subject = order.cancelled
    ? `Pedido ${order.number} cancelado: sin stock, reembolsado`
    : `${order.reservation ? "Reserva nueva" : "Pedido nuevo"} ${order.number} · ${chf(order.total, "es")}`;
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
          {order.cancelled
            ? "Pedido cancelado por falta de stock"
            : order.reservation
              ? "Reserva nueva"
              : "Pedido nuevo"}
        </Heading>
        <Text style={paragraph}>
          {order.number} · {order.shippingName} · {order.email}
        </Text>
        {order.adminUrl && (
          <Button href={order.adminUrl} style={{ ...button, marginBottom: "16px" }}>
            Abrir el pedido en el panel
          </Button>
        )}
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
            total: "Total",
            credit: "De ello, con saldo a favor",
            refundedTotal: "Reembolsado",
            until: (date) => `reservada, como muy tarde el ${date}`,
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

/** Stored JSON is not trusted to have its shape (see `orderData`). */
function shippedData(data: Record<string, unknown>) {
  const text = (key: string) =>
    typeof data[key] === "string" && data[key].trim() ? data[key].trim() : null;
  const lines = Array.isArray(data.lines) ? (data.lines as unknown[]) : [];
  return {
    number: text("number") ?? "",
    carrier: text("carrier") ?? "",
    trackingNumber: text("trackingNumber"),
    trackingUrl: webUrl(data.trackingUrl),
    moreToCome: data.moreToCome === true,
    myOrdersUrl: webUrl(data.myOrdersUrl) ?? undefined,
    lines: lines.flatMap((line) => {
      if (typeof line !== "object" || line === null) return [];
      const { name, quantity, image } = line as Record<string, unknown>;
      return typeof name === "string" && typeof quantity === "number"
        ? [{ name, quantity, image: webUrl(image) }]
        : [];
    }),
  };
}

/** F-041 CA-1: a parcel left, with its lines, the carrier and the tracking. */
function orderShipped({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const parcel = shippedData(data);
  const subject = t("shippedSubject", { number: parcel.number });
  const intro = t("shippedIntro");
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
          {t("shippedHeading")}
        </Heading>
        <Text style={paragraph}>{t("orderNumber", { number: parcel.number })}</Text>
        <Text style={paragraph}>{intro}</Text>
        <Text style={strong}>{t("shippedParcel")}</Text>
        {parcel.lines.map((line, index) => (
          <PhotoLine key={index} image={line.image}>
            {line.quantity} × {line.name}
          </PhotoLine>
        ))}
        {parcel.moreToCome && (
          <Text style={{ ...paragraph, marginTop: "12px" }}>{t("shippedMoreToCome")}</Text>
        )}
        <Text style={{ ...row, marginTop: "16px" }}>
          {t("shippedCarrier", { carrier: parcel.carrier })}
        </Text>
        {/* Edge case of the spec: without a link, only the number; without both, the carrier. */}
        {parcel.trackingNumber && (
          <Text style={row}>{t("shippedTracking", { number: parcel.trackingNumber })}</Text>
        )}
        {parcel.trackingUrl && (
          <Button href={parcel.trackingUrl} style={{ ...button, marginTop: "12px" }}>
            {t("shippedTrack")}
          </Button>
        )}
        <MyOrdersLink url={parcel.myOrdersUrl} label={t("myOrdersLink")} hint={t("myOrdersHint")} />
      </EmailLayout>
    ),
  };
}

/** F-060 CA-11: the stock of a reservation arrived and it is being prepared. */
function reservationReady({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const number = typeof data.number === "string" ? data.number : "";
  const lines = (Array.isArray(data.lines) ? data.lines : []).filter(
    (line): line is EmailLine => typeof line === "object" && line !== null,
  );
  const subject = t("reservationReadySubject", { number });
  const intro = t("reservationReadyIntro", { number });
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
          {t("reservationReadyHeading")}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        {lines.length > 0 && <Text style={strong}>{t("reservationReadyLines")}</Text>}
        {lines.map((line, index) => (
          <PhotoLine key={index} image={line.image}>
            {`${line.quantity} × ${line.name}`}
          </PhotoLine>
        ))}
        <MyOrdersLink
          url={webUrl(data.myOrdersUrl) ?? undefined}
          label={t("myOrdersLink")}
          hint={t("myOrdersHint")}
        />
      </EmailLayout>
    ),
  };
}

/** «2 × Jabón», the day and the button of F-061's two emails. */
function reservationEmail(
  kind: "Overdue" | "NewDate",
  { locale, settings, data }: TemplateContext,
  children: (t: ReturnType<typeof translator>) => ReactNode,
): ComposedEmail {
  const t = translator(locale);
  const until = str(data.until);
  const values = {
    number: str(data.number),
    date: isDay(until) ? formatDate(new Date(expiryTimestamp(until)), locale) : "",
  };
  const subject = t(`reservation${kind}Subject`, values);
  const intro = t(`reservation${kind}Intro`, values);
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
          {t(`reservation${kind}Heading`)}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        <Text style={strong}>
          {`${typeof data.units === "number" ? data.units : 1} × ${str(data.name)}`}
        </Text>
        {children(t)}
      </EmailLayout>
    ),
  };
}

/** F-061 CA-2: the date passed; two links to the same page, each with its option marked. */
function reservationOverdue(context: TemplateContext): ComposedEmail {
  const waitUrl = webUrl(context.data.waitUrl);
  const cancelUrl = webUrl(context.data.cancelUrl);
  return reservationEmail("Overdue", context, (t) => (
    <>
      <Text style={paragraph}>{t("reservationOverdueChoose")}</Text>
      {waitUrl && (
        <Button href={waitUrl} style={button}>
          {t("reservationOverdueWait")}
        </Button>
      )}
      {cancelUrl && (
        <Text style={{ ...paragraph, marginTop: "16px" }}>
          <Link href={cancelUrl} style={{ color: COLORS.brand }}>
            {t("reservationOverdueCancel")}
          </Link>
        </Text>
      )}
      <Text style={paragraph}>{t("reservationOverdueNothing")}</Text>
    </>
  ));
}

/** F-061 decision 2: the shop's new date, for who chose to wait. */
function reservationNewDate(context: TemplateContext): ComposedEmail {
  return reservationEmail("NewDate", context, (t) => (
    <MyOrdersLink
      url={webUrl(context.data.myOrdersUrl) ?? undefined}
      label={t("myOrdersLink")}
      hint={t("myOrdersHint")}
    />
  ));
}

/** F-041 CA-2 (plan D-9): thanks, and the opinion asked for as a reply to this very email. */
function orderDelivered({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const number = typeof data.number === "string" ? data.number : "";
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const subject = t("deliveredSubject", { number });
  const intro = t("deliveredIntro", { number });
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
          {name ? t("deliveredHeadingName", { name }) : t("deliveredHeading")}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        <Text style={paragraph}>{t("deliveredOpinion")}</Text>
        <Text style={paragraph}>{t("deliveredThanks", { store: settings.storeName })}</Text>
        <MyOrdersLink
          url={webUrl(data.myOrdersUrl) ?? undefined}
          label={t("myOrdersLink")}
          hint={t("myOrdersHint")}
        />
      </EmailLayout>
    ),
  };
}

/** F-043 CA-5 (plan D-7): money given back, how much, for what and when it arrives. */
function refundEmail({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const number = typeof data.number === "string" ? data.number : "";
  const amount = chf(typeof data.amount === "number" ? data.amount : 0, locale);
  const lines = (Array.isArray(data.lines) ? data.lines : []).flatMap((raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return [];
    const { name, quantity } = raw as Record<string, unknown>;
    return typeof name === "string" && name && typeof quantity === "number"
      ? [{ name, quantity }]
      : [];
  });
  // F-045 D-15: what went back as store credit is there at once; the rest goes to the card.
  const creditPart = typeof data.credit === "number" ? data.credit : 0;
  const allCredit =
    creditPart > 0 && creditPart >= (typeof data.amount === "number" ? data.amount : 0);
  const subject = t("refundSubject", { amount, number });
  const intro = allCredit
    ? t("refundCreditIntro", { amount, number })
    : t("refundIntro", { amount, number });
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
          {t("refundHeading")}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        {creditPart > 0 && !allCredit && (
          <Text style={paragraph}>
            {t("refundCreditPart", { credit: chf(creditPart, locale) })}
          </Text>
        )}
        {data.whole === true && <Text style={paragraph}>{t("refundWhole")}</Text>}
        {lines.length > 0 && (
          <>
            <Text style={strong}>{t("refundLines")}</Text>
            {lines.map((line, index) => (
              <Text key={index} style={row}>
                {line.quantity} × {line.name}
              </Text>
            ))}
          </>
        )}
        {!allCredit && <Text style={{ ...paragraph, marginTop: "16px" }}>{t("refundTiming")}</Text>}
        <Text style={paragraph}>{t("refundQuestions")}</Text>
        <MyOrdersLink
          url={webUrl(data.myOrdersUrl) ?? undefined}
          label={t("myOrdersLink")}
          hint={t("myOrdersHint")}
        />
      </EmailLayout>
    ),
  };
}

/** F-042 CA-6: the order changed before shipping: what changed, the order now and the money. */
function orderEditedEmail({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const number = typeof data.number === "string" ? data.number : "";
  const items = (value: unknown) =>
    (Array.isArray(value) ? value : []).flatMap((raw: unknown) => {
      if (typeof raw !== "object" || raw === null) return [];
      const { name, quantity, amount } = raw as Record<string, unknown>;
      return typeof name === "string" && name && typeof quantity === "number"
        ? [{ name, quantity, amount: typeof amount === "number" ? amount : null }]
        : [];
    });
  const money = (value: unknown) => (typeof value === "number" ? value : 0);
  const removed = items(data.removed);
  const added = items(data.added);
  const lines = items(data.lines);
  const subject = t("editSubject", { number });
  const intro = t("editIntro", { number });
  const payUrl = webUrl(data.payUrl);
  const list = (title: string, entries: typeof lines, sign: string) =>
    entries.length > 0 && (
      <>
        <Text style={strong}>{title}</Text>
        {entries.map((line, index) => (
          <Text key={index} style={row}>
            {sign}
            {line.quantity} × {line.name}
          </Text>
        ))}
      </>
    );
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
          {t("editHeading")}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        {data.addressChanged === true && <Text style={paragraph}>{t("editAddress")}</Text>}
        {list(t("editRemoved"), removed, "− ")}
        {list(t("editAdded"), added, "+ ")}
        <Text style={strong}>{t("editLines")}</Text>
        {lines.map((line, index) => (
          <Text key={index} style={row}>
            {line.quantity} × {line.name} · {chf(line.amount ?? 0, locale)}
          </Text>
        ))}
        <Text style={row}>
          {t("editShipping")} · {chf(money(data.shipping), locale)}
        </Text>
        <Text style={strong}>
          {t("editTotal")} · {chf(money(data.total), locale)}
        </Text>
        {money(data.credit) > 0 && (
          <Text style={paragraph}>
            {t("editCredit", { amount: chf(money(data.credit), locale) })}
          </Text>
        )}
        {money(data.card) > 0 && (
          <Text style={paragraph}>{t("editCard", { amount: chf(money(data.card), locale) })}</Text>
        )}
        {money(data.creditUsed) > 0 && (
          <Text style={paragraph}>
            {t("editCreditUsed", { amount: chf(money(data.creditUsed), locale) })}
          </Text>
        )}
        {money(data.due) > 0 && payUrl && (
          <>
            <Text style={paragraph}>
              {t("editDue", {
                amount: chf(money(data.due), locale),
                date: new Intl.DateTimeFormat(locale, DATE_FORMAT).format(
                  new Date(str(data.expiresAt) || Date.now()),
                ),
              })}
            </Text>
            <Button href={payUrl} style={button}>
              {t("editPay", { amount: chf(money(data.due), locale) })}
            </Button>
          </>
        )}
        <Text style={paragraph}>{t("refundQuestions")}</Text>
        <MyOrdersLink
          url={webUrl(data.myOrdersUrl) ?? undefined}
          label={t("myOrdersLink")}
          hint={t("myOrdersHint")}
        />
      </EmailLayout>
    ),
  };
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** F-042 plan D-14: the 7 days went by without the payment; the edit was undone. */
function orderPaymentExpiredEmail({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const number = str(data.number);
  const amount = chf(typeof data.amount === "number" ? data.amount : 0, locale);
  const subject = t("paymentExpiredSubject", { number });
  const intro = t("paymentExpiredIntro", { number, amount });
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
          {t("paymentExpiredHeading")}
        </Heading>
        <Text style={paragraph}>{intro}</Text>
        {typeof data.creditBack === "number" && data.creditBack > 0 && (
          <Text style={paragraph}>
            {t("paymentExpiredCredit", { amount: chf(data.creditBack, locale) })}
          </Text>
        )}
        <Text style={paragraph}>{t("refundQuestions")}</Text>
        <MyOrdersLink
          url={webUrl(data.myOrdersUrl) ?? undefined}
          label={t("myOrdersLink")}
          hint={t("myOrdersHint")}
        />
      </EmailLayout>
    ),
  };
}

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

/** F-007: one account email with a button to its link (verify, reset), or none (a notice). */
function accountEmail(
  kind: "Verify" | "Reset" | "Exists",
  { locale, settings, data }: TemplateContext,
): ComposedEmail {
  const t = translator(locale);
  const url = webUrl(data.url);
  const subject = t(`account${kind}Subject`, { store: settings.storeName });
  return {
    subject,
    element: (
      <EmailLayout
        lang={locale}
        title={subject}
        preview={t(`account${kind}Body`)}
        texts={{ ...layoutTexts(locale, settings), footerWhy: t("accountFooterWhy") }}
        address={settings.impressumAddress}
      >
        <Heading as="h1" style={heading}>
          {t(`account${kind}Heading`)}
        </Heading>
        <Text style={paragraph}>{t(`account${kind}Body`)}</Text>
        {url && kind !== "Exists" && (
          <>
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
              {t(`account${kind}Button`)}
            </Button>
            <Text style={{ ...paragraph, marginTop: "24px" }}>
              {t("accountLinkFallback", { url })}
            </Text>
          </>
        )}
        <Text style={paragraph}>{t("accountNotYou")}</Text>
      </EmailLayout>
    ),
  };
}

/** F-063 CA-4: a variant the customer asked about is back, with a button to it. */
function restockEmail({ locale, settings, data }: TemplateContext): ComposedEmail {
  const t = translator(locale);
  const url = webUrl(data.url);
  const product = typeof data.product === "string" ? data.product : "";
  const variant = typeof data.variant === "string" && data.variant ? data.variant : null;
  const name = variant ? `${product} (${variant})` : product;
  const subject = t("restockSubject", { product, store: settings.storeName });
  return {
    subject,
    element: (
      <EmailLayout
        lang={locale}
        title={subject}
        preview={t("restockBody", { name })}
        texts={{ ...layoutTexts(locale, settings), footerWhy: t("restockFooterWhy") }}
        address={settings.impressumAddress}
      >
        <Heading as="h1" style={heading}>
          {t("restockHeading")}
        </Heading>
        <Text style={paragraph}>{t("restockBody", { name })}</Text>
        {url && (
          <>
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
              {t("restockButton")}
            </Button>
            <Text style={{ ...paragraph, marginTop: "24px" }}>
              {t("accountLinkFallback", { url })}
            </Text>
          </>
        )}
        <Text style={paragraph}>{t("restockOnce")}</Text>
      </EmailLayout>
    ),
  };
}

interface DigestRow {
  product: string;
  sku: string;
  lot?: string;
  units: number;
  expiresAt?: string;
}

function digestRows(value: unknown): DigestRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Record<string, unknown>) =>
    item && typeof item === "object"
      ? [
          {
            product: str(item.product),
            sku: str(item.sku),
            lot: typeof item.lot === "string" ? item.lot : undefined,
            units: typeof item.units === "number" ? item.units : 0,
            expiresAt: typeof item.expiresAt === "string" ? item.expiresAt : undefined,
          },
        ]
      : [],
  );
}

/** `YYYY-MM-DD` as a Spanish date, read as a calendar day (no time zone shift). */
const esDay = (day: string | undefined) =>
  day
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString("es-CH", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

/**
 * F-014 CA-5, CA-6, D-8: the daily stock digest, in Spanish like the panel: lots moved to
 * «Ofertas» today, lots expiring soon and variants that just fell to the low-stock threshold.
 */
function stockDigest({ settings, data }: TemplateContext): ComposedEmail {
  const offered = digestRows(data.offered);
  const expiring = digestRows(data.expiring);
  const lowStock = digestRows(data.lowStock);
  const day = esDay(str(data.day));
  const subject = `Resumen de stock del ${day}`;
  const adminUrl = webUrl(data.adminUrl);
  const section = (title: string, rows: DigestRow[], line: (r: DigestRow) => string) =>
    rows.length > 0 && (
      <>
        <Text style={{ ...strong, marginTop: "20px" }}>
          {title} ({rows.length})
        </Text>
        {rows.map((r, index) => (
          <Text key={index} style={row}>
            {line(r)}
          </Text>
        ))}
      </>
    );
  // F-061 CA-1, CA-2.
  const reservations = (title: string, value: unknown) => {
    const rows = (Array.isArray(value) ? (value as unknown[]) : []).filter(
      (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
    );
    return (
      rows.length > 0 && (
        <>
          <Text style={{ ...strong, marginTop: "20px" }}>
            {title} ({rows.length})
          </Text>
          {rows.map((r, index) => (
            <Text key={index} style={row}>
              {`Pedido ${str(r.number)} · ${str(r.product)}: ${typeof r.units === "number" ? r.units : 0} uds., fecha máxima ${esDay(str(r.until))}`}
            </Text>
          ))}
        </>
      )
    );
  };
  return {
    subject,
    element: (
      <EmailLayout
        lang="es"
        title={subject}
        preview={`${offered.length} a Ofertas · ${expiring.length} caducan pronto · ${lowStock.length} con stock bajo`}
        texts={{
          brand: "Sijôu",
          footerWhy: `Recibes este email porque eres la dirección de avisos de ${settings.storeName}.`,
          footerContact: "Los lotes están en el panel, en la ficha de cada variante.",
        }}
        address={null}
      >
        <Heading as="h1" style={heading}>
          Resumen de stock
        </Heading>
        {section(
          "Han pasado hoy a Ofertas",
          offered,
          (r) =>
            `${r.product} · ${r.sku} · lote ${r.lot}: ${r.units} uds., caduca el ${esDay(r.expiresAt)}`,
        )}
        {section(
          `Caducan en los próximos ${typeof data.warningDays === "number" ? data.warningDays : 30} días`,
          expiring,
          (r) =>
            `${r.product} · ${r.sku} · lote ${r.lot}: ${r.units} uds., caduca el ${esDay(r.expiresAt)}`,
        )}
        {reservations(
          "Reservas vencidas desde el último resumen: hemos preguntado al cliente",
          data.overdue,
        )}
        {reservations(
          `Reservas a ${typeof data.reservationDays === "number" ? data.reservationDays : 7} días o menos de su fecha máxima`,
          data.atRisk,
        )}
        {section("Stock bajo", lowStock, (r) => `${r.product} · ${r.sku}: quedan ${r.units} uds.`)}
        {adminUrl && (
          <Button href={adminUrl} style={{ ...button, marginTop: "24px" }}>
            Abrir el panel
          </Button>
        )}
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
  "order-shipped": orderShipped,
  "order-delivered": orderDelivered,
  "reservation-ready": reservationReady,
  "reservation-overdue": reservationOverdue,
  "reservation-new-date": reservationNewDate,
  "account-verify": (context) => accountEmail("Verify", context),
  "account-reset": (context) => accountEmail("Reset", context),
  "account-exists": (context) => accountEmail("Exists", context),
  restock: restockEmail,
  "stock-digest": stockDigest,
  refund: refundEmail,
  "order-edited": orderEditedEmail,
  "order-payment-expired": orderPaymentExpiredEmail,
};
