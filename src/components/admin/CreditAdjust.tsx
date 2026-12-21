"use client";

import { useConfig } from "@payloadcms/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";

const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });

interface FieldError {
  path: string;
  message: string;
}

/**
 * F-045 CA-9 (plan D-4): above the ledger, the balance of the email being searched and the form
 * of a manual adjustment, with its reason. The movement it writes is its own audit.
 */
export function CreditAdjust() {
  const { config } = useConfig();
  const router = useRouter();
  const search = useSearchParams().get("search")?.trim() ?? "";
  const base = useId();
  const [email, setEmail] = useState(search);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // The balance of the email the list is searching; a stale one is not shown.
  const [found, setFound] = useState<{ email: string; balance: number } | null>(null);
  const balance = found?.email === search ? found.balance : null;
  const api = `${config.routes.api}/credit-movements`;

  useEffect(() => {
    if (!search.includes("@")) return;
    const controller = new AbortController();
    fetch(`${api}/balance?email=${encodeURIComponent(search)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer: { balance?: number } | null) => {
        if (typeof answer?.balance === "number")
          setFound({ email: search, balance: answer.balance });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, search]);

  async function save() {
    setBusy(true);
    setStatus(null);
    setErrors({});
    try {
      const response = await fetch(`${api}/adjust`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, amount, comment }),
      });
      const answer = (await response.json().catch(() => ({}))) as {
        balance?: number;
        errors?: FieldError[];
      };
      if (!response.ok) {
        setErrors(Object.fromEntries((answer.errors ?? []).map((e) => [e.path, e.message])));
        setStatus({
          kind: "error",
          text: answer.errors?.map((e) => e.message).join(" ") ?? "No se ha podido guardar.",
        });
        return;
      }
      setStatus({
        kind: "ok",
        text: `Ajuste guardado. Saldo de ${email.trim().toLowerCase()}: ${CHF.format((answer.balance ?? 0) / 100)}.`,
      });
      if (email.trim().toLowerCase() === search.toLowerCase() && answer.balance !== undefined) {
        setFound({ email: search, balance: answer.balance });
      }
      setAmount("");
      setComment("");
      router.refresh();
    } catch {
      setStatus({ kind: "error", text: "No se ha podido guardar. Inténtalo de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  const field = (name: string) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${base}-${name}-error` : undefined,
  });
  const error = (name: string) =>
    errors[name] ? (
      <p id={`${base}-${name}-error`} className="credit-adjust__error">
        {errors[name]}
      </p>
    ) : null;

  return (
    <div className="credit-adjust" role="group" aria-labelledby={`${base}-title`}>
      {balance !== null && (
        <p data-credit-balance={balance}>
          Saldo de <strong>{search.toLowerCase()}</strong>:{" "}
          <strong>{CHF.format(balance / 100)}</strong>
        </p>
      )}
      <p id={`${base}-title`} className="field-label">
        Nuevo ajuste
      </p>
      <div className="credit-adjust__row">
        <div>
          <label htmlFor={`${base}-email`}>Email del cliente</label>
          <input
            id={`${base}-email`}
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            {...field("email")}
          />
          {error("email")}
        </div>
        <div>
          <label htmlFor={`${base}-amount`}>Importe (CHF)</label>
          <input
            id={`${base}-amount`}
            inputMode="decimal"
            value={amount}
            aria-describedby={[`${base}-amount-hint`, errors.amount ? `${base}-amount-error` : null]
              .filter(Boolean)
              .join(" ")}
            aria-invalid={errors.amount ? true : undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          <p id={`${base}-amount-hint`} className="credit-adjust__hint">
            10.00 abona; -10.00 descuenta.
          </p>
          {error("amount")}
        </div>
      </div>
      <div>
        <label htmlFor={`${base}-comment`}>Motivo *</label>
        <textarea
          id={`${base}-comment`}
          rows={2}
          maxLength={500}
          aria-required
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          {...field("comment")}
        />
        {error("comment")}
      </div>
      <button
        type="button"
        className="btn btn--style-primary btn--size-small"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void save()}
      >
        Guardar el ajuste
      </button>
      <p role={status?.kind === "error" ? "alert" : "status"}>{status?.text}</p>
    </div>
  );
}
