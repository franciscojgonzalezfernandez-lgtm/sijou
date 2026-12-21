import { getTranslations } from "next-intl/server";

import type { AccountFormTexts } from "@/components/account/account-form";
import { type AuthField, PASSWORD_MIN } from "@/domain/auth/auth";
import type { Locale } from "@/i18n/locales";

const FIELDS: readonly AuthField[] = ["name", "email", "password"];

type Messages = Awaited<ReturnType<typeof getTranslations<"Account">>>;
type StatusKey = Parameters<Messages>[0] extends infer K
  ? K extends `status.${infer S}`
    ? S
    : never
  : never;

/** F-007 CA-10: the texts of one account form, in the reader's language. */
export async function accountFormTexts(
  locale: Locale,
  form: {
    submit: "signIn" | "register" | "sendLink" | "savePassword" | "createAccount" | "resend";
    pending: "signingIn" | "registering" | "sending" | "saving";
    status: Partial<Record<keyof AccountFormTexts["status"], StatusKey>>;
    newPassword?: boolean;
  },
): Promise<AccountFormTexts> {
  const t = await getTranslations({ locale, namespace: "Account" });
  return {
    labels: {
      name: t("labels.name"),
      email: t("labels.email"),
      password: form.newPassword ? t("labels.newPassword") : t("labels.password"),
    },
    nameHint: t("nameHint"),
    passwordHint: t("passwordHint", { min: PASSWORD_MIN }),
    submit: t(form.submit),
    pending: t(form.pending),
    status: Object.fromEntries(
      Object.entries(form.status).map(([status, key]) => [status, t(`status.${key}`)]),
    ),
    errorSummary: Object.fromEntries(
      FIELDS.map((_, index) => [index + 1, t("errorSummary", { count: index + 1 })]),
    ),
    errors: {
      required: t("errors.required"),
      email: t("errors.email"),
      tooShort: t("errors.tooShort", { min: PASSWORD_MIN }),
      tooLong: t("errors.tooLong"),
    },
  };
}
