"use client";

import { useConfig } from "@payloadcms/ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useId, useState } from "react";

import { ORDER_STATUS_LABELS, PENDING_STATUSES, isOrderStatus } from "@/domain/orders/management";

const PENDING = "__pending";

/** Filter values from the list URL, so the form shows the filter that is applied. */
function current(params: URLSearchParams) {
  const equals = params.get("where[status][equals]");
  return {
    status: params.has("where[status][in]") ? PENDING : isOrderStatus(equals) ? equals : "",
    from: params.get("orderFrom") ?? "",
    to: params.get("orderTo") ?? "",
  };
}

/** Midnight of a calendar day in the browser's time zone (the shop's, Zürich), as ISO. */
function startOf(day: string, offsetDays = 0): string {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString();
}

/** What the export sends: the filter and search that the list is showing, nothing else. */
function exportQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of params) {
    if (key.startsWith("where[") || key === "search") query.append(key, value);
  }
  return query.toString();
}

/**
 * Order list filters (F-040 CA-1) with native, labelled controls, like the audit log's: state
 * (with «Pendientes de preparar» for HU-1) and a date range. Builds the `where` query Payload's
 * list reads, keeps the search box's text, and offers the same selection as a CSV (CA-7).
 */
export function OrderFilters() {
  const params = useSearchParams().toString();
  // A new URL (filter applied, search typed) starts the form over from that URL.
  return <FilterForm key={params} params={params} />;
}

function FilterForm({ params }: { params: string }) {
  const { config } = useConfig();
  const router = useRouter();
  const pathname = usePathname();
  const base = useId();
  const applied = new URLSearchParams(params);
  const [values, setValues] = useState(() => current(applied));

  function go(next: typeof values) {
    const query = new URLSearchParams();
    const search = applied.get("search");
    if (search) query.set("search", search);
    if (next.status === PENDING) query.set("where[status][in]", PENDING_STATUSES.join(","));
    else if (next.status) query.set("where[status][equals]", next.status);
    if (next.from) {
      query.set("where[createdAt][greater_than_equal]", startOf(next.from));
      query.set("orderFrom", next.from);
    }
    if (next.to) {
      query.set("where[createdAt][less_than]", startOf(next.to, 1));
      query.set("orderTo", next.to);
    }
    const text = query.toString();
    router.push(text ? `${pathname}?${text}` : pathname);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    go(values);
  }

  const set = (key: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((previous) => ({ ...previous, [key]: event.target.value }));
  const exported = exportQuery(applied);

  return (
    <form className="audit-filters order-filters" onSubmit={apply} aria-label="Filtrar los pedidos">
      <div className="audit-filters__field">
        <label htmlFor={`${base}-status`}>Estado</label>
        <select id={`${base}-status`} value={values.status} onChange={set("status")}>
          <option value="">Todos</option>
          <option value={PENDING}>Pendientes de preparar</option>
          {Object.entries(ORDER_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="audit-filters__field">
        <label htmlFor={`${base}-from`}>Desde</label>
        <input id={`${base}-from`} type="date" value={values.from} onChange={set("from")} />
      </div>
      <div className="audit-filters__field">
        <label htmlFor={`${base}-to`}>Hasta</label>
        <input id={`${base}-to`} type="date" value={values.to} onChange={set("to")} />
      </div>
      <div className="audit-filters__actions">
        <button type="submit" className="btn btn--style-primary btn--size-small">
          Filtrar
        </button>
        <button
          type="button"
          className="btn btn--style-secondary btn--size-small"
          onClick={() => go({ status: PENDING, from: "", to: "" })}
        >
          Pendientes de preparar
        </button>
        <button
          type="button"
          className="btn btn--style-secondary btn--size-small"
          onClick={() => router.push(pathname)}
        >
          Quitar filtros
        </button>
        <a
          className="btn btn--style-secondary btn--size-small"
          href={`${config.routes.api}/orders/export${exported ? `?${exported}` : ""}`}
          download
        >
          Exportar a CSV
        </a>
      </div>
    </form>
  );
}
