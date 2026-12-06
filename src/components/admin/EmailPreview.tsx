"use client";

import { useConfig, useDocumentInfo, useFormFields } from "@payloadcms/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

type Preview = { subject: string; html: string; text: string };

/**
 * F-006 CA-6: the email as it was (or would be) sent, inside a sandboxed frame, and the
 * "Reenviar" button. Emails with a secret link (D-6) cannot be resent and lose their body once
 * sent, so for them the panel says why instead.
 */
export function EmailPreview() {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const router = useRouter();
  const sensitive = useFormFields(([fields]) => fields.sensitive?.value === true);
  const statusId = useId();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === undefined || id === null) return;
    let cancelled = false;
    fetch(`${config.routes.api}/emails/${id}/preview`, { credentials: "include" })
      .then(async (response) => {
        const body = (await response.json()) as Partial<Preview> & { error?: string };
        if (cancelled) return;
        if (response.ok && typeof body.html === "string") setPreview(body as Preview);
        else setMessage({ kind: "error", text: body.error ?? "No se ha podido cargar el email." });
      })
      .catch(() => {
        if (!cancelled) setMessage({ kind: "error", text: "No se ha podido cargar el email." });
      });
    return () => {
      cancelled = true;
    };
  }, [id, config.routes.api]);

  if (id === undefined || id === null) return null;

  async function resend() {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`${config.routes.api}/emails/${id}/resend`, {
        method: "POST",
        credentials: "include",
      });
      const body = (await response.json()) as { id?: number; error?: string };
      if (!response.ok || body.id === undefined) {
        setMessage({ kind: "error", text: body.error ?? "No se ha podido reenviar." });
        return;
      }
      router.push(`${config.routes.admin}/collections/emails/${body.id}`);
    } catch {
      setMessage({ kind: "error", text: "No se ha podido reenviar. Inténtalo de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="email-preview">
      <div className="email-preview__actions">
        {sensitive ? (
          <p className="email-preview__note">
            Este email llevaba un enlace secreto: no se puede reenviar. Si hace falta, pide uno
            nuevo.
          </p>
        ) : (
          <button
            type="button"
            className="btn btn--style-secondary btn--size-medium"
            disabled={busy}
            aria-busy={busy || undefined}
            aria-describedby={message ? statusId : undefined}
            onClick={() => void resend()}
          >
            Reenviar
          </button>
        )}
      </div>
      <p
        id={statusId}
        role={message?.kind === "error" ? "alert" : "status"}
        className={`email-preview__status${message?.kind === "error" ? "error" : ""}`}
      >
        {message?.text}
      </p>
      {preview ? (
        <iframe
          className="email-preview__frame"
          // No scripts, no forms, no same-origin: the email is shown, never run.
          sandbox=""
          srcDoc={preview.html}
          title={`Vista previa: ${preview.subject}`}
        />
      ) : null}
    </div>
  );
}
