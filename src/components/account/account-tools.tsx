"use client";

import { useActionState, useEffect, useId } from "react";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import {
  type AccountToolState,
  deleteAccountAction,
  repeatOrderAction,
  saveLocaleAction,
} from "@/lib/account-data-actions";

/**
 * F-034: the account's small forms (CA-4, CA-5, CA-8). Each one works without JavaScript; with
 * it, the answer appears beside the form and is announced.
 */

const idle: AccountToolState = { status: "idle" };

export interface RepeatTexts {
  submit: string;
  pending: string;
  all: string;
  /** With `{names}` still to fill. */
  short: string;
  missing: string;
  none: string;
  gone: string;
  viewCart: string;
  cartHref: string;
}

/** CA-4: «Repetir pedido». */
export function RepeatOrderForm({
  locale,
  order,
  texts,
}: {
  locale: string;
  order: string;
  texts: RepeatTexts;
}) {
  const [state, action, pending] = useActionState(repeatOrderAction, idle);
  const messages: string[] = [];
  if (state.status === "repeated") {
    const list = (names: string[]) => names.join(", ");
    if (state.added.length + state.short.length === 0) messages.push(texts.none);
    else if (state.short.length + state.missing.length === 0) messages.push(texts.all);
    if (state.short.length > 0) messages.push(texts.short.replace("{names}", list(state.short)));
    if (state.missing.length > 0) {
      messages.push(texts.missing.replace("{names}", list(state.missing)));
    }
  }
  const added = state.status === "repeated" && state.added.length + state.short.length > 0;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="order" value={order} />
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? texts.pending : texts.submit}
        </Button>
      </div>
      <div role="status" className="type-body-sm flex flex-col gap-1">
        {state.status === "gone" && <p>{texts.gone}</p>}
        {messages.map((message) => (
          <p key={message}>{message}</p>
        ))}
        {added && (
          <p>
            <a href={texts.cartHref} className="text-accent-ink underline underline-offset-4">
              {texts.viewCart}
            </a>
          </p>
        )}
      </div>
    </form>
  );
}

export interface LocaleTexts {
  label: string;
  submit: string;
  saved: string;
  invalid: string;
  /** Each language's own name. */
  names: Record<string, string>;
}

/** CA-5: the language of the account's emails. */
export function LocaleForm({
  locale,
  current,
  texts,
}: {
  locale: string;
  current: string;
  texts: LocaleTexts;
}) {
  const [state, action, pending] = useActionState(saveLocaleAction, idle);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <Select label={texts.label} name="preferred" defaultValue={current} className="max-w-xs">
        {Object.entries(texts.names).map(([value, name]) => (
          <option key={value} value={value} lang={value}>
            {name}
          </option>
        ))}
      </Select>
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {texts.submit}
        </Button>
      </div>
      <p role="status" className="type-body-sm">
        {state.status === "saved" && texts.saved}
        {state.status === "invalid" && texts.invalid}
      </p>
    </form>
  );
}

export interface DeleteTexts {
  label: string;
  submit: string;
  pending: string;
  invalid: string;
}

/** CA-8: deleting the account asks for its email again. */
export function DeleteAccountForm({ locale, texts }: { locale: string; texts: DeleteTexts }) {
  const [state, action, pending] = useActionState(deleteAccountAction, idle);
  const field = useId();
  useEffect(() => {
    if (state.status === "invalid") document.getElementById(field)?.focus();
  }, [state, field]);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <TextField
        id={field}
        label={texts.label}
        name="confirm"
        type="email"
        autoComplete="off"
        required
        className="max-w-sm"
        error={state.status === "invalid" ? texts.invalid : undefined}
      />
      <div>
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? texts.pending : texts.submit}
        </Button>
      </div>
    </form>
  );
}
