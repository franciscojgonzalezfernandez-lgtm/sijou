import config from "@payload-config";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { getPayload } from "payload";

import { PageShell } from "@/components/shell/page-shell";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { CHOICES, reservationUrl } from "@/domain/orders/reservation-choices";
import { expiryTimestamp } from "@/domain/stock/lots";
import type { LocalizedPaths } from "@/i18n/alternates";
import { formatDate } from "@/i18n/formats";
import { locales } from "@/i18n/locales";
import { localeOf } from "@/i18n/paths";
import { currentCustomer } from "@/lib/auth/customer";
import { confirmChoice } from "@/lib/reservation-actions";
import { readChoice } from "@/lib/reservation-choices";

/**
 * F-061 CA-3 (plan D-4): a reservation past its latest date, from the links of its email or from
 * the account. Opening it chooses nothing: mail filters open links too, so only the button of the
 * form counts. No JavaScript of its own, kept out of search engines and never sent on as a
 * referrer. It shows no personal data and no prices, like «Mis pedidos».
 */
export const instant = false;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/reservation/[token]">): Promise<Metadata> {
  const t = await getTranslations({
    locale: await localeOf(params),
    namespace: "ReservationChoice",
  });
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const PROBLEMS = ["choose", "limited", "failed"] as const;

export default async function ReservationPage({
  params,
  searchParams,
}: PageProps<"/[locale]/reservation/[token]">) {
  const locale = await localeOf(params);
  const { token } = await params;
  const query = await searchParams;
  await connection();
  const customer = await currentCustomer();
  const found = await readChoice(await getPayload({ config }), token, customer?.email ?? null);
  if (!found) notFound();

  const t = await getTranslations({ locale, namespace: "ReservationChoice" });
  const day = (value: string) => formatDate(new Date(expiryTimestamp(value)), locale);
  const paths = Object.fromEntries(
    locales.map((other) => [other, reservationUrl("", other, token)]),
  ) as LocalizedPaths;
  const { view } = found;
  // Who chose to wait can still cancel, signed in, while there is no new date (D-7).
  const canCancel = view === "waiting" && found.owner;
  const problem =
    view === "open" || canCancel ? PROBLEMS.find((one) => one === query.result) : undefined;
  const marked = CHOICES.find((one) => one === query.choice);

  return (
    <PageShell paths={paths}>
      <main
        id="main"
        tabIndex={-1}
        className="page-gutter mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 py-10"
        data-reservation={view}
      >
        <div className="flex flex-col gap-3">
          <h1 className="type-title text-brand">{t(view === "open" ? "title" : "metaTitle")}</h1>
          <p className="type-body measure font-semibold">
            {t("line", { units: found.units, name: found.product, number: found.number })}
          </p>
          {view === "open" ? (
            <p className="type-body measure">{t("intro", { date: day(found.until) })}</p>
          ) : (
            <p className="type-body measure" role="status">
              {view === "newDate"
                ? t("newDate", { date: found.newDate ? day(found.newDate) : "" })
                : t(view)}
            </p>
          )}
        </div>

        {problem && (
          <p role="alert" className="type-body border-danger measure rounded-md border p-3">
            {t(problem)}
          </p>
        )}

        {view === "open" && (
          <form action={confirmChoice} className="flex flex-col items-start gap-6">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="token" value={token} />
            <fieldset className="flex w-full flex-col gap-4">
              <legend className="type-subtitle text-brand mb-3">{t("question")}</legend>
              {CHOICES.map((choice) => (
                <div key={choice} className="border-line flex gap-3 rounded-md border p-4">
                  <input
                    type="radio"
                    id={`choice-${choice}`}
                    name="choice"
                    value={choice}
                    required
                    defaultChecked={marked === choice}
                    aria-describedby={`choice-${choice}-hint`}
                    className="accent-accent mt-0.5 size-6 shrink-0"
                  />
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`choice-${choice}`} className="type-body font-semibold">
                      {t(choice)}
                    </label>
                    <p id={`choice-${choice}-hint`} className="type-body measure">
                      {t(`${choice}Hint`)}
                    </p>
                  </div>
                </div>
              ))}
            </fieldset>
            <Button type="submit">{t("confirm")}</Button>
          </form>
        )}

        {canCancel && (
          <form action={confirmChoice} className="flex flex-col items-start gap-4">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="choice" value="cancel" />
            <p className="type-body measure">
              {t("waitingCancel")} {t("cancelHint")}
            </p>
            <Button type="submit" variant="secondary">
              {t("confirmCancel")}
            </Button>
          </form>
        )}

        <div className="type-body flex flex-col gap-3">
          {view === "waiting" && !found.owner && <p className="measure">{t("waitingAccount")}</p>}
          <p className="flex flex-wrap gap-6">
            <Link href="/account">{t("account")}</Link>
            <Link href="/products">{t("keepShopping")}</Link>
          </p>
        </div>
      </main>
    </PageShell>
  );
}
