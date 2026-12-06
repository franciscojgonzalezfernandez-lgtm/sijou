"use client";

import { useEffect } from "react";

import { reportClientError } from "@/components/observability/error-reporter";
import de from "../../messages/de.json";
import en from "../../messages/en.json";
import es from "../../messages/es.json";

const TEXTS = { en: en.Error, de: de.Error, es: es.Error } as const;
type Lang = keyof typeof TEXTS;

function langOf(): Lang {
  if (typeof window === "undefined") return "en";
  const first = window.location.pathname.split("/")[1];
  return first === "de" || first === "es" ? first : "en";
}

/**
 * Last-resort error page (F-020 CA-5) when the root layout itself fails: no layout, no messages
 * provider and no styles, so the texts come straight from the message files and the styles are
 * inline.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // F-005 CA-1: reported only if the reporter was set up before the layout failed; a server-side
  // layout failure was already reported on the server.
  useEffect(() => reportClientError(error), [error]);
  const lang = langOf();
  const t = TEXTS[lang];
  return (
    <html lang={lang}>
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          maxWidth: "40rem",
          margin: "4rem auto",
          padding: "0 1rem",
          lineHeight: 1.5,
          background: "#f6f3ec",
          color: "#2b2620",
        }}
      >
        <title>{t.title}</title>
        <main id="main">
          <h1>{t.title}</h1>
          <p>{t.description}</p>
          <p>
            <button
              type="button"
              onClick={() => retry()}
              style={{ minHeight: "2.75rem", padding: "0 1.25rem", fontSize: "1rem" }}
            >
              {t.retry}
            </button>
          </p>
          <p>
            <a href={`/${lang}`} style={{ color: "#3f4a26" }}>
              {t.backHome}
            </a>
          </p>
        </main>
      </body>
    </html>
  );
}
