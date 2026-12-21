"use client";

import { useActionState, useEffect, useRef } from "react";

import { Checkbox } from "@/components/ui/choice";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import {
  ADDRESS_FIELDS,
  ADDRESS_MAX,
  type Address,
  type AddressError,
  type AddressField,
} from "@/domain/account/address";
import { type AddressState, saveAddressAction } from "@/lib/address-actions";

export interface AddressTexts {
  labels: Record<AddressField, string>;
  chooseCountry: string;
  makeDefault: string;
  submit: string;
  pending: string;
  saved: string;
  full: string;
  gone: string;
  /** «Revisa 2 campos:», already in the reader's language, for each possible count. */
  errorSummary: Record<number, string>;
  errors: Record<AddressError, string>;
}

const AUTOCOMPLETE: Record<AddressField, string> = {
  name: "shipping name",
  company: "shipping organization",
  line1: "shipping address-line1",
  line2: "shipping address-line2",
  postalCode: "shipping postal-code",
  city: "shipping address-level2",
  country: "shipping country",
  phone: "shipping tel",
};

const REQUIRED: ReadonlySet<AddressField> = new Set([
  "name",
  "line1",
  "postalCode",
  "city",
  "country",
]);

/**
 * F-034 CA-2: adds an address or changes one (`address` with its `id`). Works without JavaScript;
 * with it, the focus goes to the first wrong field, or to the answer.
 */
export function AddressForm({
  locale,
  prefix,
  address,
  isDefault = false,
  countries,
  texts,
}: {
  locale: string;
  /** Keeps the ids of several forms on one page apart. */
  prefix: string;
  address?: Address & { id: number };
  isDefault?: boolean;
  countries: { code: string; name: string }[];
  texts: AddressTexts;
}) {
  const [state, action, pending] = useActionState<AddressState, FormData>(saveAddressAction, {
    status: "idle",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const errors = state.status === "invalid" ? state.errors : {};
  const wrong = ADDRESS_FIELDS.filter((field) => errors[field]);

  useEffect(() => {
    if (state.status === "invalid") {
      const first = ADDRESS_FIELDS.find((field) => state.errors[field]);
      if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    } else if (state.status !== "idle") {
      statusRef.current?.focus();
      if (state.status === "saved" && !address) formRef.current?.reset();
    }
  }, [state, address]);

  const id = (field: AddressField) => `${prefix}-${field}`;
  const common = (field: AddressField) => {
    const code = errors[field];
    return {
      id: id(field),
      name: field,
      label: texts.labels[field],
      error: code ? texts.errors[code] : undefined,
      required: REQUIRED.has(field),
      autoComplete: AUTOCOMPLETE[field],
    };
  };
  const value = (field: Exclude<AddressField, "country">) => {
    if (!address) return undefined;
    return (field === "postalCode" ? address.postalCode : address[field]) ?? "";
  };
  const message =
    state.status === "saved" || state.status === "full" || state.status === "gone"
      ? texts[state.status]
      : null;

  return (
    <form ref={formRef} action={action} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      {address && <input type="hidden" name="id" value={address.id} />}
      {message && (
        <p
          ref={statusRef}
          tabIndex={-1}
          role={state.status === "saved" ? "status" : "alert"}
          className={`rounded-md border p-3 ${state.status === "saved" ? "border-accent" : "border-danger-ink text-danger-ink"}`}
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
      {(["name", "company", "line1", "line2", "postalCode", "city"] as const).map((field) => (
        <TextField
          key={field}
          {...common(field)}
          type="text"
          maxLength={ADDRESS_MAX[field]}
          defaultValue={value(field)}
          className={field === "postalCode" ? "max-w-40" : "max-w-md"}
        />
      ))}
      <Select {...common("country")} defaultValue={address?.country ?? ""} className="max-w-md">
        <option value="" disabled>
          {texts.chooseCountry}
        </option>
        {countries.map((country) => (
          <option key={country.code} value={country.code}>
            {country.name}
          </option>
        ))}
      </Select>
      <TextField
        {...common("phone")}
        type="tel"
        maxLength={ADDRESS_MAX.phone}
        defaultValue={value("phone")}
        className="max-w-xs"
      />
      {!isDefault && <Checkbox id={`${prefix}-default`} name="default" label={texts.makeDefault} />}
      <div>
        <Button type="submit" variant="secondary" loading={pending}>
          {pending ? texts.pending : texts.submit}
        </Button>
      </div>
    </form>
  );
}
