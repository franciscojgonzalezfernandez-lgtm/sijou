import { JsonLd } from "@/components/seo/json-ld";
import { plainText } from "@/domain/catalog/rich-text";
import { faqJsonLd } from "@/domain/seo/json-ld";
import type { StorePage } from "@/lib/pages";

import { PageText } from "./page-text";

/** CA-4: native fold-outs, so keyboard and screen readers work without any script. */
export function Faq({ page }: { page: StorePage }) {
  if (page.questions.length === 0) return null;
  return (
    <>
      <JsonLd
        data={faqJsonLd(
          page.questions.map(({ question, answer }) => ({ question, answer: plainText(answer) })),
        )}
      />
      <div className="border-line border-t">
        {page.questions.map(({ id, question, answer }) => (
          <details key={id} className="border-line border-b">
            <summary className="text-ink min-h-11 cursor-pointer py-3 font-semibold">
              {question}
            </summary>
            <div className="pb-4">
              <PageText data={answer} page={page} />
            </div>
          </details>
        ))}
      </div>
    </>
  );
}
