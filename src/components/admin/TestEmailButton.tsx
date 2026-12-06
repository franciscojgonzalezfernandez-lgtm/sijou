"use client";

import { useConfig } from "@payloadcms/ui";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

const LOCALES = [
  { value: "es", label: "Español" },
  { value: "en", label: "Inglés" },
  { value: "de", label: "Alemán" },
] as const;

/** F-006 D-10: sends a test email to the signed-in admin, in the chosen language. */
export function TestEmailButton() {
  const { config } = useConfig();
  const router = useRouter();
  const selectId = useId();
  const statusId = useId();
  const [locale, setLocale] = useState<string>("es");
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch(`${config.routes.api}/emails/test`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const body = (await response.json()) as { id?: number; error?: string };
      if (!response.ok) {
        setStatus({ kind: "error", text: body.error ?? "No se ha podido enviar." });
        return;
      }
      setStatus({ kind: "ok", text: "Email de prueba creado. Está en la lista de abajo." });
      // Re-reads the list on the server, so the new email shows without losing this message.
      router.refresh();
    } catch {
      setStatus({ kind: "error", text: "No se ha podido enviar. Inténtalo de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="test-email" role="group" aria-labelledby={`${selectId}-title`}>
      <p id={`${selectId}-title`} className="field-label">
        Email de prueba
      </p>
      <div className="test-email__row">
        <label htmlFor={selectId}>Idioma</label>
        <select
          id={selectId}
          className="native-select__input"
          value={locale}
          onChange={(event) => setLocale(event.target.value)}
        >
          {LOCALES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn--style-secondary btn--size-medium"
          disabled={busy}
          aria-busy={busy || undefined}
          aria-describedby={status ? statusId : undefined}
          onClick={() => void send()}
        >
          Enviarme un email de prueba
        </button>
      </div>
      <p
        id={statusId}
        role={status?.kind === "error" ? "alert" : "status"}
        className={`test-email__status${status?.kind === "error" ? "error" : ""}`}
      >
        {status?.text}
      </p>
    </div>
  );
}
