import { render } from "@react-email/render";

import type { TemplateId } from "@/domain/email/outbox";

import { TEMPLATES, type TemplateContext } from "./templates";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** F-006 CA-5: subject, HTML and the plain-text version of a template in a language. */
export async function renderEmail(
  template: TemplateId,
  context: TemplateContext,
): Promise<RenderedEmail> {
  const { subject, element } = TEMPLATES[template](context);
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject, html, text };
}
