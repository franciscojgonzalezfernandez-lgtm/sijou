"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";

import type { ExchangeLine } from "@/domain/orders/exchanges";
import type { LineStatus, OrderStatus } from "@/domain/orders/management";
import {
  REASON_MAX,
  REFUND_SOURCES,
  type RefundSource,
  canRefund,
  partiallyRefunded,
  planRefund,
  refundable,
  unitsLeft,
} from "@/domain/orders/refunds";

/** F-043: what `RefundPanel` needs of the order (the API's shape). */
export interface RefundOrder {
  status: OrderStatus;
  total: number;
  shipping: number;
  refunded: number;
  refundStatus?: string | null;
  lines?:
    | {
        id: string;
        name: string;
        kind: "product" | "packaging";
        quantity: number;
        unitPrice: number;
        status: LineStatus;
        variantId: number;
        refundedQuantity?: number | null;
        refundedAmount?: number | null;
      }[]
    | null;
  refunds?:
    | {
        id: string;
        stripeRefundId: string;
        amount: number;
        /** F-045 D-15: the part that went back as store credit. */
        credit?: number | null;
        shipping?: number | null;
        lines?: { lineId: string; quantity: number; amount: number }[] | null;
        reason?: string | null;
        source: RefundSource;
        exchangeId?: string | null;
        createdAt: string;
        createdBy?: string | null;
      }[]
    | null;
  exchanges?:
    | {
        id: string;
        kind: string;
        status: string;
        lines?: ExchangeLine[] | null;
        refundDue?: number | null;
      }[]
    | null;
}

type Act = (path: string, body: unknown, done: string) => Promise<boolean>;

interface Lot {
  id: number;
  variant: number;
  code: string;
  quantityAvailable: number;
  expiresAt?: string | null;
}

const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });
const money = (rappen: number) => CHF.format(rappen / 100);
const DATE_TIME = new Intl.DateTimeFormat("es-CH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
});
const DAY = new Intl.DateTimeFormat("es-CH", { dateStyle: "short", timeZone: "Europe/Zurich" });

/** Our controls live inside Payload's document form: Enter must not submit that form. */
const keepForm = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) {
    event.preventDefault();
  }
};

const newRequest = () => crypto.randomUUID();

/** CHF typed by the admin, for the button only; the server reads it again. */
function typedRappen(value: string): number | null {
  const raw = value.trim().replace(",", ".");
  return /^\d{1,6}(\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : null;
}

function Field(props: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const errorId = `${props.id}-error`;
  const hintId = `${props.id}-hint`;
  const describedBy =
    [props.hint ? hintId : null, props.error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className="order-panel__field">
      <label htmlFor={props.id}>{props.label}</label>
      {props.children(describedBy)}
      {props.hint && (
        <p id={hintId} className="order-panel__hint">
          {props.hint}
        </p>
      )}
      {props.error && (
        <p id={errorId} className="order-panel__error">
          {props.error}
        </p>
      )}
    </div>
  );
}

/**
 * F-043: the refunds of one order, inside `OrderPanel`. What was given back (CA-3, CA-4, CA-7),
 * the out-of-stock refund to repeat (F-033), and the form: lines and units, back to the stock in
 * a lot (CA-2), the shipping and an amount that can go down to anything above 0 (CA-1).
 */
export function RefundPanel({
  order,
  busy,
  errors,
  act,
  lotsApi,
}: {
  order: RefundOrder;
  busy: boolean;
  errors: Record<string, string>;
  act: Act;
  lotsApi: string;
}) {
  const base = useId();
  const lines = (order.lines ?? []).map((line) => ({
    ...line,
    refundedQuantity: line.refundedQuantity ?? 0,
    refundedAmount: line.refundedAmount ?? 0,
  }));
  const refunds = order.refunds ?? [];
  const state = {
    status: order.status,
    total: order.total,
    shipping: order.shipping,
    refunded: order.refunded,
    lines,
    refunds: refunds.map((refund) => ({
      stripeRefundId: refund.stripeRefundId,
      amount: refund.amount,
      shipping: refund.shipping ?? 0,
      source: refund.source,
      exchangeId: refund.exchangeId ?? null,
    })),
  };
  const left = refundable(state);
  const open = canRefund(state);
  const names = new Map(lines.map((line) => [line.id, line.name]));
  const pending = (order.exchanges ?? []).filter(
    (entry) =>
      entry.kind === "withdrawal" &&
      typeof entry.refundDue === "number" &&
      !refunds.some((refund) => refund.exchangeId === entry.id),
  );

  const [requestId, setRequestId] = useState(newRequest);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [lotIds, setLotIds] = useState<Record<string, string>>({});
  const [shipping, setShipping] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [exchangeId, setExchangeId] = useState<string | null>(null);
  const [lots, setLots] = useState<Lot[]>([]);

  const variants = [...new Set(lines.map((line) => line.variantId))].sort().join(",");
  useEffect(() => {
    if (!open || !variants) return;
    const controller = new AbortController();
    const query = `where[variant][in]=${variants}&depth=0&limit=200&sort=expiresAt`;
    fetch(`${lotsApi}?${query}`, { credentials: "include", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : { docs: [] }))
      .then((answer: { docs?: Lot[] }) => setLots(answer.docs ?? []))
      .catch(() => undefined);
    return () => controller.abort();
  }, [lotsApi, open, variants]);

  const chosen = lines
    .map((line) => ({ line, quantity: Number(quantities[line.id] || 0) }))
    .filter((entry) => Number.isInteger(entry.quantity) && entry.quantity > 0);
  const proposal = planRefund(state, {
    requestId,
    lines: chosen.map(({ line, quantity }) => ({
      lineId: line.id,
      quantity,
      restock: false,
      lotId: null,
    })),
    shipping,
    amount: null,
    reason: null,
    exchangeId: null,
  });
  const proposed = proposal.ok ? proposal.plan.proposed : 0;
  const typed = amount.trim() ? typedRappen(amount) : proposed;

  function reset() {
    setRequestId(newRequest());
    setQuantities({});
    setRestock({});
    setLotIds({});
    setShipping(false);
    setAmount("");
    setReason("");
    setExchangeId(null);
  }

  /** Plan D-8: the withdrawal's lines and amount, already back on the shelf when received. */
  function fromWithdrawal(entry: (typeof pending)[number]) {
    const units: Record<string, string> = {};
    for (const line of entry.lines ?? []) {
      units[line.lineId] = String(
        Number(units[line.lineId] ?? 0) + (line.outcome === "sealBroken" ? 0 : line.quantity),
      );
    }
    setQuantities(units);
    setRestock({});
    setAmount(((entry.refundDue ?? 0) / 100).toFixed(2));
    setExchangeId(entry.id);
  }

  async function submit() {
    const ok = await act(
      "/refunds",
      {
        requestId,
        lines: chosen.map(({ line, quantity }) => ({
          lineId: line.id,
          quantity,
          restock: restock[line.id] === true,
          lotId: lotIds[line.id] ? Number(lotIds[line.id]) : null,
        })),
        shipping,
        amount: amount.trim() || null,
        reason,
        exchangeId,
      },
      "Reembolso hecho en Stripe. El cliente recibirá un email.",
    );
    if (ok) reset();
  }

  return (
    <>
      <h3 id={`${base}-title`}>Reembolsos</h3>
      {partiallyRefunded(state) && (
        <p data-refund-state="partial">
          Reembolsado parcialmente: <strong>{money(order.refunded)}</strong> de {money(order.total)}
        </p>
      )}
      {order.refundStatus === "pending" && (
        <div className="order-panel__form" role="group" aria-labelledby={`${base}-shortage`}>
          <h4 id={`${base}-shortage`}>Reembolso por falta de stock pendiente</h4>
          <p className="order-panel__hint">
            Stripe no pudo devolver las líneas sin stock al crear el pedido. Repetirlo usa la misma
            clave: nunca se devuelve dos veces.
          </p>
          <div>
            <button
              type="button"
              className="btn btn--style-primary btn--size-small"
              disabled={busy}
              onClick={() =>
                void act("/refunds/shortage", {}, "Reembolso por falta de stock hecho.")
              }
            >
              Repetir el reembolso
            </button>
          </div>
        </div>
      )}

      {refunds.length > 0 ? (
        <ul className="order-panel__list" aria-labelledby={`${base}-title`}>
          {refunds.map((refund) => (
            <li key={refund.id} data-refund={refund.stripeRefundId}>
              <p>
                <strong>{money(refund.amount)}</strong> · {REFUND_SOURCES[refund.source]}
                {refund.shipping ? ` · incluye el envío (${money(refund.shipping)})` : ""}
                {refund.credit ? ` · de ello, ${money(refund.credit)} como saldo a favor` : ""}
              </p>
              {(refund.lines ?? []).length > 0 && (
                <p>
                  {(refund.lines ?? [])
                    .map((line) => `${line.quantity} × ${names.get(line.lineId) ?? "—"}`)
                    .join(", ")}
                </p>
              )}
              {refund.reason && <p className="order-panel__note">{refund.reason}</p>}
              <p className="order-panel__hint">
                {DATE_TIME.format(new Date(refund.createdAt))}
                {refund.createdBy ? ` · ${refund.createdBy}` : ""} · {refund.stripeRefundId}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="order-panel__hint">Sin reembolsos.</p>
      )}

      {open && (
        <div className="order-panel__form" role="group" aria-labelledby={`${base}-form`}>
          <h4 id={`${base}-form`}>Reembolsar</h4>
          <p className="order-panel__hint">
            Quedan {money(left.max)} por reembolsar. El dinero vuelve por Stripe al medio de pago
            del cliente.
          </p>
          {pending.map((entry) => (
            <p key={entry.id}>
              <button
                type="button"
                className="btn btn--style-secondary btn--size-small"
                disabled={busy}
                onClick={() => fromWithdrawal(entry)}
              >
                Rellenar con el desistimiento ({money(entry.refundDue ?? 0)})
              </button>
            </p>
          ))}
          {exchangeId && (
            <p className="order-panel__hint" data-refund-withdrawal={exchangeId}>
              Reembolso del desistimiento: las unidades ya volvieron al stock al recibirlo.
            </p>
          )}
          {lines
            .filter((line) => unitsLeft(line) > 0)
            .map((line) => {
              const id = `${base}-units-${line.id}`;
              const units = Number(quantities[line.id] || 0);
              const variantLots = lots.filter((lot) => lot.variant === line.variantId);
              return (
                <div key={line.id} className="order-panel__row" data-refund-line={line.id}>
                  <Field
                    id={id}
                    label={`Unidades de ${line.name}`}
                    hint={`Quedan ${unitsLeft(line)} · ${money(line.unitPrice)} cada una`}
                    error={errors.lines}
                  >
                    {(describedBy) => (
                      <input
                        onKeyDown={keepForm}
                        id={id}
                        type="number"
                        min={0}
                        max={unitsLeft(line)}
                        inputMode="numeric"
                        value={quantities[line.id] ?? ""}
                        aria-invalid={errors.lines ? true : undefined}
                        aria-describedby={describedBy}
                        onChange={(event) =>
                          setQuantities({ ...quantities, [line.id]: event.target.value })
                        }
                      />
                    )}
                  </Field>
                  {units > 0 && !exchangeId && line.status !== "reserved" && (
                    <div className="order-panel__field">
                      <label>
                        <input
                          type="checkbox"
                          onKeyDown={keepForm}
                          checked={restock[line.id] === true}
                          onChange={(event) =>
                            setRestock({ ...restock, [line.id]: event.target.checked })
                          }
                        />{" "}
                        Devolver al stock
                      </label>
                    </div>
                  )}
                  {units > 0 && restock[line.id] && !exchangeId && (
                    <Field id={`${base}-lot-${line.id}`} label="Lote">
                      {(describedBy) => (
                        <select
                          onKeyDown={keepForm}
                          id={`${base}-lot-${line.id}`}
                          value={lotIds[line.id] ?? ""}
                          aria-describedby={describedBy}
                          onChange={(event) =>
                            setLotIds({ ...lotIds, [line.id]: event.target.value })
                          }
                        >
                          <option value="">El lote de donde salió</option>
                          {variantLots.map((lot) => (
                            <option key={lot.id} value={lot.id}>
                              {lot.code}
                              {lot.expiresAt
                                ? ` · caduca ${DAY.format(new Date(lot.expiresAt))}`
                                : ""}
                              {` · ${lot.quantityAvailable} uds.`}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  )}
                </div>
              );
            })}
          {left.shipping > 0 && (
            <div className="order-panel__field">
              <label>
                <input
                  type="checkbox"
                  onKeyDown={keepForm}
                  checked={shipping}
                  onChange={(event) => setShipping(event.target.checked)}
                />{" "}
                Incluir el envío ({money(left.shipping)})
              </label>
              {errors.shipping && <p className="order-panel__error">{errors.shipping}</p>}
            </div>
          )}
          <div className="order-panel__row">
            <Field
              id={`${base}-amount`}
              label="Importe (CHF)"
              hint={`Propuesto: ${money(proposed)}. Puedes bajarlo; como máximo ${money(left.max)}.`}
              error={errors.amount}
            >
              {(describedBy) => (
                <input
                  onKeyDown={keepForm}
                  id={`${base}-amount`}
                  inputMode="decimal"
                  placeholder={(proposed / 100).toFixed(2)}
                  value={amount}
                  aria-invalid={errors.amount ? true : undefined}
                  aria-describedby={describedBy}
                  onChange={(event) => setAmount(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field id={`${base}-reason`} label="Motivo (opcional)" error={errors.reason}>
            {(describedBy) => (
              <textarea
                id={`${base}-reason`}
                rows={2}
                maxLength={REASON_MAX}
                value={reason}
                aria-invalid={errors.reason ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
          <div>
            <button
              type="button"
              className="btn btn--style-primary btn--size-small"
              disabled={busy || typed === null || typed <= 0}
              onClick={() => void submit()}
            >
              {typed !== null && typed > 0 ? `Reembolsar ${money(typed)}` : "Reembolsar"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
