"use client";

import { useActionState, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { controlClasses, describedBy, FieldShell } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";

import { FIELDS, type Field, type FieldError, SUBJECTS, type Subject } from "@/domain/contact/form";
import { type ContactState, sendContact } from "@/lib/contact-actions";

export interface ContactTexts {
  labels: Record<Field, string>;
  chooseSubject: string;
  subjects: Record<Subject, string>;
  honeypot: string;
  privacy: string;
  send: string;
  sending: string;
  sent: string;
  limited: string;
  failed: string;
  /** Already in the reader's language, with `#` for the count. */
  errorSummary: { one: string; other: string };
  errors: Record<FieldError, string>;
}

/**
 * F-052 plan: the page's only island. The form posts to the Server Action and works without
 * JavaScript; with it, the answer shows in place and the focus goes to the first error or to
 * the confirmation (CA-5).
 */
export function ContactForm({
  locale,
  texts,
  stamp,
}: {
  locale: string;
  texts: ContactTexts;
  stamp: string;
}) {
  const [state, action, pending] = useActionState<ContactState, FormData>(sendContact, {
    status: "idle",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const errors = state.status === "invalid" ? state.errors : {};
  const wrong = FIELDS.filter((field) => errors[field]);

  useEffect(() => {
    if (state.status === "invalid") {
      const first = FIELDS.find((field) => state.errors[field]);
      if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    } else if (state.status !== "idle") {
      statusRef.current?.focus();
      if (state.status === "sent") formRef.current?.reset();
    }
  }, [state]);

  const error = (name: Field) => {
    const code = errors[name];
    return code ? texts.errors[code] : undefined;
  };
  const common = (name: Field) => ({
    id: `contact-${name}`,
    name,
    label: texts.labels[name],
    error: error(name),
  });

  const message =
    state.status === "sent" || state.status === "limited" || state.status === "failed"
      ? texts[state.status]
      : null;

  return (
    <form ref={formRef} action={action} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="stamp" value={stamp} />
      {message && (
        <p
          ref={statusRef}
          tabIndex={-1}
          role={state.status === "sent" ? "status" : "alert"}
          className={`rounded-md border p-3 ${state.status === "sent" ? "border-accent" : "border-danger-ink text-danger-ink"}`}
        >
          {message}
        </p>
      )}
      {wrong.length > 0 && (
        <div role="alert" className="border-danger-ink rounded-md border p-3">
          <p className="text-danger-ink font-semibold">
            {(wrong.length === 1 ? texts.errorSummary.one : texts.errorSummary.other).replace(
              "#",
              String(wrong.length),
            )}
          </p>
          <ul className="list-disc pl-6">
            {wrong.map((name) => (
              <li key={name}>
                <a href={`#contact-${name}`} className="text-accent-ink underline">
                  {texts.labels[name]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <TextField {...common("name")} type="text" autoComplete="name" required maxLength={100} />
      <TextField {...common("email")} type="email" autoComplete="email" required maxLength={254} />
      <TextField {...common("order")} type="text" maxLength={40} />
      <Select {...common("subject")} required defaultValue="">
        <option value="" disabled>
          {texts.chooseSubject}
        </option>
        {SUBJECTS.map((subject) => (
          <option key={subject} value={subject}>
            {texts.subjects[subject]}
          </option>
        ))}
      </Select>
      <FieldShell
        id="contact-message"
        label={texts.labels.message}
        error={error("message")}
        required
      >
        <textarea
          id="contact-message"
          name="message"
          required
          rows={6}
          maxLength={5000}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={describedBy("contact-message", undefined, error("message"))}
          className={controlClasses}
        />
      </FieldShell>
      {/* CA-3: a field people never see; bots that fill every field give themselves away. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="contact-website">{texts.honeypot}</label>
        <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <p className="type-body-sm text-ink-muted">{texts.privacy}</p>
      <Button type="submit" loading={pending} className="self-start">
        {pending ? texts.sending : texts.send}
      </Button>
    </form>
  );
}
