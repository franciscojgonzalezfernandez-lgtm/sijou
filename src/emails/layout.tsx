import { Body, Container, Head, Hr, Html, Preview, Section, Text } from "@react-email/components";
import type { ReactNode } from "react";

/** Brand colours with AA contrast on white and on linen (F-004 tokens). */
export const COLORS = { ink: "#2B2620", brand: "#33421E", muted: "#5C554B", line: "#E2DDD3" };

const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

export interface LayoutTexts {
  brand: string;
  footerWhy: string;
  footerContact: string;
}

/**
 * F-006 CA-5: the frame of every email. A text wordmark instead of an image (mail clients block
 * images and SVG), one 600 px column, 16 px text, tables marked as presentational by React Email,
 * the shop's contact and Impressum address in the footer.
 */
export function EmailLayout({
  lang,
  title,
  preview,
  texts,
  address,
  children,
}: {
  lang: string;
  /** The subject: mail clients that open the email as a page show it (WCAG 2.4.2). */
  title: string;
  preview: string;
  texts: LayoutTexts;
  address: string | null;
  children: ReactNode;
}) {
  return (
    <Html lang={lang} dir="ltr">
      <Head>
        <title>{title}</title>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: "#F6F4F1", margin: 0, padding: "24px 0", fontFamily: FONT }}>
        <Container style={{ maxWidth: "600px", backgroundColor: "#FFFFFF", padding: "32px 24px" }}>
          <Text
            style={{
              fontFamily: "Georgia, 'Times New Roman', serif",
              fontSize: "28px",
              lineHeight: "32px",
              color: COLORS.brand,
              margin: "0 0 24px",
            }}
          >
            {texts.brand}
          </Text>
          <Section>{children}</Section>
          <Hr style={{ borderColor: COLORS.line, margin: "32px 0 16px" }} />
          <Text style={footer}>{texts.footerContact}</Text>
          <Text style={footer}>{texts.footerWhy}</Text>
          {address && <Text style={{ ...footer, whiteSpace: "pre-line" }}>{address}</Text>}
        </Container>
      </Body>
    </Html>
  );
}

const footer = { fontSize: "14px", lineHeight: "20px", color: COLORS.muted, margin: "0 0 8px" };

/** Body paragraph: 16 px, 24 px line height. */
export const paragraph = {
  fontSize: "16px",
  lineHeight: "24px",
  color: COLORS.ink,
  margin: "0 0 16px",
};

export const heading = {
  fontSize: "22px",
  lineHeight: "28px",
  color: COLORS.ink,
  margin: "0 0 16px",
  fontWeight: 600,
};
