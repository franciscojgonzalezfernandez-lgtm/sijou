import { getTranslations } from "next-intl/server";

import { Link } from "@/components/ui/link";
import { OTHER } from "@/domain/pages/glossary";
import type { Locale } from "@/i18n/locales";
import type { StorePage } from "@/lib/pages";

const anchor = (letter: string) => `letter-${letter === OTHER ? "other" : letter.toLowerCase()}`;

/** CA-5: ingredients in alphabetical order, with an index of the letters in use. */
export async function Glossary({ page, locale }: { page: StorePage; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "Pages" });
  if (page.glossary.length === 0) return <p className="type-body">{t("glossaryEmpty")}</p>;
  return (
    <>
      <nav aria-label={t("letters")}>
        <ul className="flex flex-wrap gap-1">
          {page.glossary.map(({ letter }) => (
            <li key={letter}>
              <a
                href={`#${anchor(letter)}`}
                aria-label={letter === OTHER ? t("otherLetters") : undefined}
                className="text-accent-ink hover:bg-subtle inline-flex size-11 items-center justify-center rounded-md font-semibold underline underline-offset-4"
              >
                {letter}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {page.glossary.map(({ letter, entries }) => (
        <section key={letter} aria-labelledby={anchor(letter)} className="flex flex-col gap-6">
          <h2
            id={anchor(letter)}
            className="type-subtitle text-brand border-line scroll-mt-4 border-b pb-1"
          >
            {letter === OTHER ? t("otherLetters") : letter}
          </h2>
          {entries.map((entry) => (
            <article key={entry.id} className="flex flex-col gap-1">
              <h3 className="type-heading text-ink">{entry.name}</h3>
              {entry.inci && (
                <p className="type-body-sm text-ink-muted">{t("inci", { name: entry.inci })}</p>
              )}
              <p className="type-body whitespace-pre-line">{entry.properties}</p>
              {entry.products.length > 0 && (
                <>
                  <p className="type-body-sm text-ink-muted mt-1">{t("foundIn")}</p>
                  <ul className="flex flex-wrap gap-x-6">
                    {entry.products.map((product) => (
                      <li key={product.slug}>
                        <Link
                          variant="nav"
                          href={{ pathname: "/products/[slug]", params: { slug: product.slug } }}
                        >
                          {product.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          ))}
        </section>
      ))}
    </>
  );
}
