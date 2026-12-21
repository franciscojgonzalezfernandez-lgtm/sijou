"use client";

import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import {
  COMMENT_MAX,
  EXCHANGE_KINDS,
  EXCHANGE_REASONS,
  EXCHANGE_STATUSES,
  type ExchangeKind,
  type ExchangeLine,
  type ExchangeReason,
  type ExchangeStatus,
  OUTCOMES,
  type Outcome,
  canClose,
  canReplace,
  isOpen,
  returnable,
  withdrawalWindow,
} from "@/domain/orders/exchanges";
import { CARRIER_MAX, TRACKING_MAX, URL_MAX, type LineStatus } from "@/domain/orders/management";
import { zurichToday } from "@/domain/stock/lots";

/** F-044: what `ExchangePanel` needs of the order (the API's shape). */
export interface ExchangeOrder {
  status: string;
  country: string;
  lines?:
    | {
        id: string;
        name: string;
        kind: "product" | "packaging";
        quantity: number;
        status: LineStatus;
      }[]
    | null;
  shipments?: { id: string; lineIds?: string[] | null; deliveredAt?: string | null }[] | null;
  exchanges?:
    | {
        id: string;
        kind: ExchangeKind;
        reason?: ExchangeReason | null;
        comment?: string | null;
        status: ExchangeStatus;
        lines?: ExchangeLine[] | null;
        returnCost?: number | null;
        refundDue?: number | null;
        createdAt: string;
        createdBy?: string | null;
      }[]
    | null;
}

type Act = (path: string, body: unknown, done: string) => Promise<boolean>;

const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });
const money = (rappen: number) => CHF.format(rappen / 100);
const DAY = new Intl.DateTimeFormat("es-CH", { dateStyle: "short", timeZone: "UTC" });
const day = (iso: string) => DAY.format(new Date(`${iso}T12:00:00Z`));
const DATE_TIME = new Intl.DateTimeFormat("es-CH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
});

const CARRIERS = ["Die Post", "DHL", "DPD", "UPS", "Planzer"];

/** Our controls live inside Payload's document form: Enter must not submit that form. */
const keepForm = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) {
    event.preventDefault();
  }
};

function Field(props: {
  id: string;
  label: string;
  error?: string;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const errorId = `${props.id}-error`;
  return (
    <div className="order-panel__field">
      <label htmlFor={props.id}>{props.label}</label>
      {props.children(props.error ? errorId : undefined)}
      {props.error && (
        <p id={errorId} className="order-panel__error">
          {props.error}
        </p>
      )}
    </div>
  );
}

/**
 * F-044: exchanges and EU withdrawals of one order, inside `OrderPanel`. The withdrawal window
 * (CA-9), each case with its lines and amounts (CA-2, CA-5, CA-7), and the form of the step that
 * comes next: open (CA-1), receive (CA-3, CA-8), send the replacement (CA-4) or close (CA-2).
 */
export function ExchangePanel({
  order,
  busy,
  errors,
  act,
}: {
  order: ExchangeOrder;
  busy: boolean;
  errors: Record<string, string>;
  act: Act;
}) {
  const base = useId();
  const lines = order.lines ?? [];
  const shipments = order.shipments ?? [];
  const exchanges = order.exchanges ?? [];
  const name = new Map(lines.map((line) => [line.id, line.name]));
  const term = withdrawalWindow(
    {
      country: order.country,
      shipments: shipments.map((parcel) => ({
        lineIds: parcel.lineIds ?? [],
        deliveredAt: parcel.deliveredAt ?? null,
      })),
    },
    zurichToday(),
  );
  const cases = exchanges.map((entry) => ({ ...entry, lines: entry.lines ?? [] }));
  const open = cases.find(isOpen);
  const products = lines.filter((line) => line.kind === "product" && line.status === "shipped");

  const [kind, setKind] = useState<ExchangeKind>("exchange");
  const [reason, setReason] = useState<ExchangeReason | "">("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [cost, setCost] = useState("");
  const [comment, setComment] = useState("");
  const [outcomes, setOutcomes] = useState<Record<string, Outcome | "">>({});
  const [receivedCost, setReceivedCost] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");

  const windowText =
    term.kind === "open"
      ? `Dentro del plazo de desistimiento hasta el ${day(term.until)}.`
      : term.kind === "closed"
        ? `Fuera del plazo de desistimiento (terminó el ${day(term.until)}).`
        : term.kind === "notEu"
          ? "Envío fuera de la UE: sin derecho de desistimiento; se aplica la política de cambios."
          : "El plazo de desistimiento empieza cuando el pedido esté entregado.";

  async function openCase() {
    const ok = await act(
      "/exchanges",
      {
        kind,
        reason: kind === "exchange" ? reason : null,
        comment,
        returnCost: cost,
        lines: products.map((line) => ({
          lineId: line.id,
          quantity: Number(quantities[line.id] || 0),
        })),
      },
      kind === "exchange" ? "Cambio abierto." : "Desistimiento registrado.",
    );
    if (ok) {
      setQuantities({});
      setCost("");
      setComment("");
      setReason("");
    }
  }

  return (
    <>
      <h3 id={`${base}-title`}>Cambios y devoluciones</h3>
      <p data-withdrawal-window={term.kind}>{windowText}</p>

      {cases.length > 0 && (
        <ul className="order-panel__list" aria-labelledby={`${base}-title`}>
          {cases.map((entry) => (
            <li key={entry.id} data-exchange={entry.id}>
              <p>
                <strong>
                  {EXCHANGE_KINDS[entry.kind]}
                  {entry.reason ? ` · ${EXCHANGE_REASONS[entry.reason]}` : ""}
                </strong>
                {" · "}
                <span data-exchange-status={entry.status}>{EXCHANGE_STATUSES[entry.status]}</span>
              </p>
              <p>
                {entry.lines
                  .map(
                    (line) =>
                      `${line.quantity} × ${name.get(line.lineId) ?? "—"}${
                        line.outcome ? ` (${OUTCOMES[line.outcome]})` : ""
                      }`,
                  )
                  .join(", ")}
              </p>
              {entry.comment && <p className="order-panel__note">{entry.comment}</p>}
              {typeof entry.returnCost === "number" && (
                <p>Envío de vuelta pagado por la tienda: {money(entry.returnCost)}</p>
              )}
              {typeof entry.refundDue === "number" && (
                <p>
                  Importe a reembolsar: <strong>{money(entry.refundDue)}</strong> (hazlo desde
                  Stripe hasta que el panel tenga reembolsos)
                </p>
              )}
              <p className="order-panel__hint">
                Abierto el {DATE_TIME.format(new Date(entry.createdAt))}
                {entry.createdBy ? ` por ${entry.createdBy}` : ""}
              </p>

              {entry.status === "requested" && (
                <div className="order-panel__form" role="group" aria-labelledby={`${base}-receive`}>
                  <h4 id={`${base}-receive`}>Recibir el paquete devuelto</h4>
                  {entry.lines.map((line) => {
                    const id = `${base}-outcome-${line.lineId}`;
                    return (
                      <Field
                        key={line.lineId}
                        id={id}
                        label={`Qué pasa con ${line.quantity} × ${name.get(line.lineId) ?? "—"}`}
                        error={errors.lines}
                      >
                        {(describedBy) => (
                          <select
                            onKeyDown={keepForm}
                            id={id}
                            value={outcomes[line.lineId] ?? ""}
                            aria-invalid={errors.lines ? true : undefined}
                            aria-describedby={describedBy}
                            onChange={(event) =>
                              setOutcomes({
                                ...outcomes,
                                [line.lineId]: event.target.value as Outcome,
                              })
                            }
                          >
                            <option value="">Elige…</option>
                            {(Object.keys(OUTCOMES) as Outcome[])
                              .filter((key) => key !== "sealBroken" || entry.kind === "withdrawal")
                              .map((key) => (
                                <option key={key} value={key}>
                                  {OUTCOMES[key]}
                                </option>
                              ))}
                          </select>
                        )}
                      </Field>
                    );
                  })}
                  <Field
                    id={`${base}-received-cost`}
                    label="Coste del envío de vuelta (CHF, opcional)"
                    error={errors.returnCost}
                  >
                    {(describedBy) => (
                      <input
                        onKeyDown={keepForm}
                        id={`${base}-received-cost`}
                        inputMode="decimal"
                        value={receivedCost}
                        aria-invalid={errors.returnCost ? true : undefined}
                        aria-describedby={describedBy}
                        onChange={(event) => setReceivedCost(event.target.value)}
                      />
                    )}
                  </Field>
                  <div>
                    <button
                      type="button"
                      className="btn btn--style-primary btn--size-small"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          `/exchanges/${entry.id}/received`,
                          {
                            lines: entry.lines.map((line) => ({
                              lineId: line.lineId,
                              outcome: outcomes[line.lineId] ?? "",
                            })),
                            ...(receivedCost.trim() ? { returnCost: receivedCost } : {}),
                          },
                          "Devolución recibida.",
                        )
                      }
                    >
                      Marcar como recibido
                    </button>
                  </div>
                </div>
              )}

              {canReplace(entry) && (
                <div className="order-panel__form" role="group" aria-labelledby={`${base}-replace`}>
                  <h4 id={`${base}-replace`}>Enviar la sustitución</h4>
                  <p className="order-panel__hint">
                    Sale del stock (primero lo que caduca antes), lo paga la tienda y el cliente
                    recibe el email con el seguimiento.
                  </p>
                  <div className="order-panel__row">
                    <Field
                      id={`${base}-replace-carrier`}
                      label="Transportista *"
                      error={errors.carrier}
                    >
                      {(describedBy) => (
                        <input
                          onKeyDown={keepForm}
                          id={`${base}-replace-carrier`}
                          value={carrier}
                          maxLength={CARRIER_MAX}
                          list={`${base}-carriers`}
                          aria-required
                          aria-invalid={errors.carrier ? true : undefined}
                          aria-describedby={describedBy}
                          onChange={(event) => setCarrier(event.target.value)}
                        />
                      )}
                    </Field>
                    <datalist id={`${base}-carriers`}>
                      {CARRIERS.map((value) => (
                        <option key={value} value={value} />
                      ))}
                    </datalist>
                    <Field
                      id={`${base}-replace-tracking`}
                      label="Número de seguimiento"
                      error={errors.trackingNumber}
                    >
                      {(describedBy) => (
                        <input
                          onKeyDown={keepForm}
                          id={`${base}-replace-tracking`}
                          value={tracking}
                          maxLength={TRACKING_MAX}
                          aria-invalid={errors.trackingNumber ? true : undefined}
                          aria-describedby={describedBy}
                          onChange={(event) => setTracking(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field
                      id={`${base}-replace-url`}
                      label="Enlace de seguimiento"
                      error={errors.trackingUrl}
                    >
                      {(describedBy) => (
                        <input
                          onKeyDown={keepForm}
                          id={`${base}-replace-url`}
                          type="url"
                          value={trackingUrl}
                          maxLength={URL_MAX}
                          aria-invalid={errors.trackingUrl ? true : undefined}
                          aria-describedby={describedBy}
                          onChange={(event) => setTrackingUrl(event.target.value)}
                        />
                      )}
                    </Field>
                  </div>
                  {errors.stock && <p className="order-panel__error">{errors.stock}</p>}
                  <div>
                    <button
                      type="button"
                      className="btn btn--style-primary btn--size-small"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          `/exchanges/${entry.id}/replacement`,
                          { carrier, trackingNumber: tracking, trackingUrl },
                          "Sustitución enviada.",
                        )
                      }
                    >
                      Enviar la sustitución
                    </button>
                  </div>
                </div>
              )}

              {canClose(entry) && (
                <div>
                  <button
                    type="button"
                    className="btn btn--style-secondary btn--size-small"
                    disabled={busy}
                    onClick={() => void act(`/exchanges/${entry.id}/close`, {}, "Caso cerrado.")}
                  >
                    Cerrar el caso
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {order.status === "delivered" && !open && products.length > 0 && (
        <div className="order-panel__form" role="group" aria-labelledby={`${base}-open`}>
          <h4 id={`${base}-open`}>Abrir un cambio o un desistimiento</h4>
          <fieldset className="order-panel__lines">
            <legend>Tipo</legend>
            {(Object.keys(EXCHANGE_KINDS) as ExchangeKind[]).map((value) => (
              <label key={value} className="order-panel__check">
                <input
                  onKeyDown={keepForm}
                  type="radio"
                  name={`${base}-kind`}
                  value={value}
                  checked={kind === value}
                  disabled={value === "withdrawal" && term.kind !== "open"}
                  onChange={() => setKind(value)}
                />
                <span>{EXCHANGE_KINDS[value]}</span>
              </label>
            ))}
            {errors.kind && <p className="order-panel__error">{errors.kind}</p>}
          </fieldset>
          {kind === "exchange" && (
            <Field id={`${base}-reason`} label="Motivo *" error={errors.reason}>
              {(describedBy) => (
                <select
                  onKeyDown={keepForm}
                  id={`${base}-reason`}
                  value={reason}
                  aria-required
                  aria-invalid={errors.reason ? true : undefined}
                  aria-describedby={describedBy}
                  onChange={(event) => setReason(event.target.value as ExchangeReason)}
                >
                  <option value="">Elige…</option>
                  {(Object.keys(EXCHANGE_REASONS) as ExchangeReason[]).map((value) => (
                    <option key={value} value={value}>
                      {EXCHANGE_REASONS[value]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <fieldset
            className="order-panel__lines"
            aria-describedby={errors.lines ? `${base}-lines-error` : undefined}
          >
            <legend>Unidades que vuelven</legend>
            <div className="order-panel__row">
              {products.map((line) => {
                const max = returnable({ exchanges: cases }, line);
                const id = `${base}-qty-${line.id}`;
                return (
                  <div key={line.id} className="order-panel__field">
                    <label htmlFor={id}>
                      {line.name} (máx. {max})
                    </label>
                    <input
                      onKeyDown={keepForm}
                      id={id}
                      type="number"
                      min={0}
                      max={max}
                      step={1}
                      value={quantities[line.id] ?? ""}
                      placeholder="0"
                      onChange={(event) =>
                        setQuantities({ ...quantities, [line.id]: event.target.value })
                      }
                    />
                  </div>
                );
              })}
            </div>
            {errors.lines && (
              <p id={`${base}-lines-error`} className="order-panel__error">
                {errors.lines}
              </p>
            )}
          </fieldset>
          <div className="order-panel__row">
            <Field
              id={`${base}-cost`}
              label="Coste del envío de vuelta (CHF, opcional)"
              error={errors.returnCost}
            >
              {(describedBy) => (
                <input
                  onKeyDown={keepForm}
                  id={`${base}-cost`}
                  inputMode="decimal"
                  value={cost}
                  aria-invalid={errors.returnCost ? true : undefined}
                  aria-describedby={describedBy}
                  onChange={(event) => setCost(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field id={`${base}-comment`} label="Comentario (opcional)" error={errors.comment}>
            {(describedBy) => (
              <textarea
                id={`${base}-comment`}
                rows={2}
                maxLength={COMMENT_MAX}
                value={comment}
                aria-invalid={errors.comment ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => setComment(event.target.value)}
              />
            )}
          </Field>
          <div>
            <button
              type="button"
              className="btn btn--style-primary btn--size-small"
              disabled={busy}
              onClick={() => void openCase()}
            >
              Abrir el caso
            </button>
          </div>
        </div>
      )}
    </>
  );
}
