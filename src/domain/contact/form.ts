/** F-052 CA-2, CA-5: the contact form's fields and what is wrong with them. Pure. */
import { isValidEmail } from "@/domain/settings/settings";

export const SUBJECTS = ["order", "product", "shipping", "other"] as const;
export type Subject = (typeof SUBJECTS)[number];

export const FIELDS = ["name", "email", "order", "subject", "message"] as const;
export type Field = (typeof FIELDS)[number];
export type FieldError = "required" | "invalid" | "tooLong" | "tooShort";

export const MAX_LENGTH: Record<Field, number> = {
  name: 100,
  email: 254,
  order: 40,
  subject: 20,
  message: 5000,
};
export const MIN_MESSAGE = 10;

export interface ContactMessage {
  name: string;
  email: string;
  order: string | null;
  subject: Subject;
  message: string;
}

export type ContactCheck =
  { ok: true; value: ContactMessage } | { ok: false; errors: Partial<Record<Field, FieldError>> };

const isSubject = (value: string): value is Subject =>
  (SUBJECTS as readonly string[]).includes(value);

/** Reads the posted fields; never trusts what the browser already checked. */
export function checkContact(raw: (field: Field) => unknown): ContactCheck {
  const text = (field: Field) => {
    const value = raw(field);
    return typeof value === "string" ? value.trim() : "";
  };
  const values = Object.fromEntries(FIELDS.map((field) => [field, text(field)])) as Record<
    Field,
    string
  >;
  const errors: Partial<Record<Field, FieldError>> = {};
  for (const field of FIELDS) {
    const value = values[field];
    if (value.length > MAX_LENGTH[field]) errors[field] = "tooLong";
    else if (!value && field !== "order") errors[field] = "required";
  }
  if (!errors.email && !isValidEmail(values.email)) errors.email = "invalid";
  if (!errors.subject && !isSubject(values.subject)) errors.subject = "invalid";
  if (!errors.message && values.message.length < MIN_MESSAGE) errors.message = "tooShort";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: values.name,
      email: values.email,
      order: values.order || null,
      subject: values.subject as Subject,
      message: values.message,
    },
  };
}
