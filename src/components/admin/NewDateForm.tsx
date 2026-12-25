"use client";

import { useConfig } from "@payloadcms/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";

/** F-061 CA-5, D-7: the new latest date of a variant's overdue reservations. */
export function NewDateForm({ variantId, count }: { variantId: number; count: number }) {
  const { config } = useConfig();
  const router = useRouter();
  const id = useId();
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${config.routes.api}/orders/reservations/new-date`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variant: variantId, until }),
      });
      if (response.ok) {
        // The view is drawn again on the server, without this form when nothing is overdue.
        router.refresh();
        return;
      }
      const answer = (await response.json().catch(() => null)) as {
        errors?: { message: string }[];
      } | null;
      setError(answer?.errors?.[0]?.message ?? "No se ha podido guardar. Inténtalo de nuevo.");
    } catch {
      setError("No se ha podido guardar. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="reservations__date" onSubmit={(event) => void save(event)} noValidate>
      <label htmlFor={`${id}-until`}>
        {count === 1
          ? "Nueva fecha máxima de la reserva vencida"
          : `Nueva fecha máxima de las ${count} reservas vencidas`}
      </label>
      <p id={`${id}-hint`}>
        Quien ha elegido esperar recibe un email con la fecha. Nadie pierde su puesto.
      </p>
      <div className="reservations__date-row">
        <input
          id={`${id}-until`}
          type="date"
          value={until}
          aria-required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={(event) => setUntil(event.target.value)}
        />
        <button
          type="submit"
          className="btn btn--style-secondary btn--size-small"
          aria-disabled={busy || undefined}
        >
          Guardar la fecha
        </button>
      </div>
      <p id={`${id}-error`} role="alert" className="stock-panel__error">
        {error}
      </p>
    </form>
  );
}
