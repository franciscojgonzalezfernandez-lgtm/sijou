"use client";

import { useActionState, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";

import type { AuthError, AuthField } from "@/domain/auth/auth";
import {
  type AccountState,
  createAccount,
  requestReset,
  resetPassword,
  signIn,
  signUp,
} from "@/lib/account-actions";

const ACTIONS = {
  signIn,
  signUp,
  createAccount,
  requestReset,
  resetPassword,
};

export type AccountFormKind = keyof typeof ACTIONS;
type Status = Exclude<AccountState["status"], "idle" | "invalid">;

export interface AccountFormTexts {
  labels: Record<AuthField, string>;
  nameHint?: string;
  /** For a new password: how long it has to be (CA-4). */
  passwordHint?: string;
  submit: string;
  pending: string;
  /** The message for each answer this form can get. */
  status: Partial<Record<Status, string>>;
  /** «Revisa 2 campos:», already in the reader's language, for each possible count. */
  errorSummary: Record<number, string>;
  errors: Record<AuthError, string>;
}

/** The answers that are good news: announced politely, the rest as alerts. */
const GOOD: readonly Status[] = ["sent", "done"];

/**
 * F-007 CA-10: one account form (sign in, sign up, links, new password). It posts to its Server
 * Action and works without JavaScript; with it, the answer shows in place and the focus goes to
 * the first wrong field or to the message.
 */
export function AccountForm({
  kind,
  fields,
  hidden,
  texts,
  passwordAutoComplete = "current-password",
}: {
  kind: AccountFormKind;
  fields: readonly AuthField[];
  hidden: Record<string, string>;
  texts: AccountFormTexts;
  passwordAutoComplete?: "current-password" | "new-password";
}) {
  const [state, action, pending] = useActionState<AccountState, FormData>(ACTIONS[kind], {
    status: "idle",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const errors = state.status === "invalid" ? state.errors : {};
  const wrong = fields.filter((field) => errors[field]);
  const id = (field: AuthField) => `${kind}-${field}`;

  useEffect(() => {
    if (state.status === "invalid") {
      const first = fields.find((field) => state.errors[field]);
      if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    } else if (state.status !== "idle") {
      statusRef.current?.focus();
    }
  }, [state, fields]);

  const message =
    state.status !== "idle" && state.status !== "invalid" ? texts.status[state.status] : undefined;
  const error = (field: AuthField) => {
    const code = errors[field];
    return code ? texts.errors[code] : undefined;
  };

  return (
    <form ref={formRef} action={action} noValidate className="flex flex-col gap-5">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {message && (
        <p
          ref={statusRef}
          tabIndex={-1}
          role={GOOD.includes(state.status as Status) ? "status" : "alert"}
          className={`rounded-md border p-3 ${GOOD.includes(state.status as Status) ? "border-accent" : "border-danger-ink text-danger-ink"}`}
        >
          {message}
        </p>
      )}
      {wrong.length > 0 && (
        <div role="alert" className="border-danger-ink rounded-md border p-3">
          <p className="text-danger-ink font-semibold">{texts.errorSummary[wrong.length]}</p>
          <ul className="list-disc pl-6">
            {wrong.map((field) => (
              <li key={field}>
                <a href={`#${id(field)}`} className="text-accent-ink underline">
                  {texts.labels[field]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {fields.includes("name") && (
        <TextField
          id={id("name")}
          name="name"
          label={texts.labels.name}
          hint={texts.nameHint}
          error={error("name")}
          type="text"
          autoComplete="name"
          maxLength={100}
        />
      )}
      {fields.includes("email") && (
        <TextField
          id={id("email")}
          name="email"
          label={texts.labels.email}
          error={error("email")}
          type="email"
          autoComplete="email"
          required
          maxLength={254}
        />
      )}
      {fields.includes("password") && (
        <TextField
          id={id("password")}
          name="password"
          label={texts.labels.password}
          hint={passwordAutoComplete === "new-password" ? texts.passwordHint : undefined}
          error={error("password")}
          type="password"
          autoComplete={passwordAutoComplete}
          required
          maxLength={1000}
        />
      )}
      <Button type="submit" loading={pending} className="self-start">
        {pending ? texts.pending : texts.submit}
      </Button>
    </form>
  );
}
