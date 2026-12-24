"use client";

import { type KeyboardEvent, useEffect, useId, useState } from "react";

import {
  type EditAddress,
  type EditPlan,
  EDIT_SETTLEMENTS,
  PAYMENT_STATUSES,
  type PaymentStatus,
  type Settlement,
  editableLine,
  editBlocker,
} from "@/domain/orders/edits";
import { isOpen } from "@/domain/orders/exchanges";
import type { FieldError, LineStatus, OrderStatus } from "@/domain/orders/management";

/** F-042: what `EditPanel` needs of the order (the API's shape). */
export interface EditOrder {
  status: OrderStatus;
  shippingName: string;
  addressLine1: string;
  addressLine2?: string | null;
  postalCode: string;
  city: string;
  state?: string | null;
  country: string;
  phone?: string | null;
  company?: string | null;
  lines?:
    | {
        id: string;
        name: string;
        sku?: string | null;
        kind: "product" | "packaging";
        quantity: number;
        unitPrice: number;
        originalPrice: number;
        status: LineStatus;
        variantId: number;
        refundedQuantity?: number | null;
      }[]
    | null;
  exchanges?: { status: string }[] | null;
  edits?:
    | {
        id: string;
        address?: { before: EditAddress; after: EditAddress } | null;
        removed?: { name: string; quantity: number }[] | null;
        added?: { name: string; quantity: number }[] | null;
        totalBefore: number;
        totalAfter: number;
        difference: number;
        settlement: keyof typeof EDIT_SETTLEMENTS;
        createdAt: string;
        createdBy?: string | null;
      }[]
    | null;
}

type Act = (path: string, body: unknown, done: string) => Promise<boolean>;

const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });
const money = (rappen: number) => CHF.format(rappen / 100);
const signed = (rappen: number) => (rappen > 0 ? `+${money(rappen)}` : money(rappen));
const DATE_TIME = new Intl.DateTimeFormat("es-CH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
});

/** Our controls live inside Payload's document form: Enter must not submit that form. */
const keepForm = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key === "Enter") event.preventDefault();
};

const ADDRESS_FIELDS: { key: keyof EditAddress; label: string; required?: boolean }[] = [
  { key: "shippingName", label: "Nombre", required: true },
  { key: "company", label: "Empresa" },
  { key: "addressLine1", label: "Dirección", required: true },
  { key: "addressLine2", label: "Dirección (línea 2)" },
  { key: "postalCode", label: "Código postal", required: true },
  { key: "city", label: "Ciudad", required: true },
  { key: "state", label: "Región" },
  { key: "country", label: "País (código ISO, p. ej. CH)", required: true },
  { key: "phone", label: "Teléfono" },
];

const addressOf = (order: EditOrder): EditAddress => ({
  shippingName: order.shippingName,
  addressLine1: order.addressLine1,
  addressLine2: order.addressLine2 ?? "",
  postalCode: order.postalCode,
  city: order.city,
  state: order.state ?? "",
  country: order.country,
  phone: order.phone ?? "",
  company: order.company ?? "",
});

const toErrors = (list: FieldError[] | undefined) =>
  Object.fromEntries((list ?? []).map((error) => [error.path, error.message]));

function settlementText(settlement: Settlement): string {
  if (settlement.kind === "none") return "El total no cambia: no hay nada que liquidar.";
  if (settlement.kind === "charge") {
    const charge = [
      settlement.creditUsed > 0
        ? `Se toman ${money(settlement.creditUsed)} del saldo a favor del cliente`
        : null,
      settlement.due > 0
        ? `se le piden ${money(settlement.due)} con un enlace de pago que dura 7 días; hasta que pague, el pedido no se puede enviar, y si no paga, la edición se deshace`
        : null,
      settlement.waived > 0
        ? `${money(settlement.waived)} no se cobran (Stripe no cobra menos de 0,50 CHF)`
        : null,
    ].filter(Boolean);
    const text = charge.join("; ");
    return `La edición encarece el pedido. ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  }
  const parts = [
    settlement.card > 0 ? `${money(settlement.card)} vuelven a la tarjeta` : null,
    settlement.credit > 0 ? `${money(settlement.credit)} van al saldo a favor del cliente` : null,
  ].filter(Boolean);
  return `${parts.join(" y ")}.`;
}

/** Plan D-11: a payment of an edit, as `/api/orders/:id/payments` gives it. */
interface Payment {
  id: number;
  amount: number;
  creditUsed: number;
  status: PaymentStatus;
  expiresAt: string;
  paidAt: string | null;
}

const date = (iso: string) =>
  new Intl.DateTimeFormat("es-CH", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );

/**
 * F-042: editing the order before it ships, inside `OrderPanel`. The edits already made (CA-6)
 * and, while the order can be edited (CA-1), the form: the address (CA-2), units to remove and
 * products to add by SKU (CA-3), «Calcular» to see the new total and how the difference is
 * settled, and «Confirmar edición» (CA-5). The server computes both; nothing here is trusted.
 */
export function EditPanel({
  order,
  api,
  busy,
  errors,
  act,
}: {
  order: EditOrder;
  api: string;
  busy: boolean;
  errors: Record<string, string>;
  act: Act;
}) {
  const base = useId();
  const lines = (order.lines ?? []).map((line) => ({
    ...line,
    sku: line.sku ?? "",
    refundedQuantity: line.refundedQuantity ?? 0,
  }));
  const edits = order.edits ?? [];
  const [payments, setPayments] = useState<Payment[]>([]);
  useEffect(() => {
    // Plan D-11: read again whenever the order changes (an edit, a payment closed).
    const controller = new AbortController();
    fetch(`${api}/payments`, { credentials: "include", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : { payments: [] }))
      .then((answer: { payments?: Payment[] }) => setPayments(answer.payments ?? []))
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, order]);
  const blocker = editBlocker({
    pendingPayment: payments.some(
      (payment) => payment.status === "pending" || payment.status === "stuck",
    ),
    status: order.status,
    openExchange: (order.exchanges ?? []).some((exchange) =>
      isOpen({ status: exchange.status as never }),
    ),
    lines,
  });

  const [editing, setEditing] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [address, setAddress] = useState<EditAddress>(() => addressOf(order));
  const [remove, setRemove] = useState<Record<string, string>>({});
  const [add, setAdd] = useState<{ sku: string; quantity: string }[]>([{ sku: "", quantity: "" }]);
  const [toCard, setToCard] = useState(false);
  const [preview, setPreview] = useState<{ plan: EditPlan; settlement: Settlement } | null>(null);
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const shown = { ...previewErrors, ...errors };

  /** Any change makes the last «Calcular» stale. */
  function changed<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setPreview(null);
    };
  }
  const setAddressField = changed(setAddress);
  const setRemoveUnits = changed(setRemove);
  const setAddRows = changed(setAdd);
  const setCard = changed(setToCard);

  const body = () => ({
    requestId,
    address,
    remove: lines
      .filter((line) => Number(remove[line.id] || 0) > 0)
      .map((line) => ({ lineId: line.id, quantity: Number(remove[line.id]) })),
    add: add.filter((row) => row.sku.trim() || row.quantity.trim()),
    toCard,
  });

  async function calculate() {
    setChecking(true);
    setPreviewErrors({});
    try {
      const response = await fetch(`${api}/edits/preview`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body()),
      });
      const answer = (await response.json().catch(() => ({}))) as {
        plan?: EditPlan;
        settlement?: Settlement;
        errors?: FieldError[];
      };
      if (response.ok && answer.plan && answer.settlement) {
        setPreview({ plan: answer.plan, settlement: answer.settlement });
      } else {
        setPreview(null);
        setPreviewErrors(
          toErrors(answer.errors ?? [{ path: "status", message: "No se ha podido calcular." }]),
        );
      }
    } catch {
      setPreviewErrors({ status: "No se ha podido calcular. Inténtalo de nuevo." });
    } finally {
      setChecking(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    const ok = await act(
      "/edits",
      { ...body(), expectedDifference: preview.plan.difference },
      "Pedido editado. El cliente recibirá un email con el pedido actualizado.",
    );
    if (ok) {
      setEditing(false);
      setPreview(null);
      setRemove({});
      setAdd([{ sku: "", quantity: "" }]);
      setToCard(false);
      setRequestId(crypto.randomUUID());
    }
  }

  const error = (path: string) =>
    shown[path] ? (
      <p id={`${base}-${path}-error`} className="order-panel__error">
        {shown[path]}
      </p>
    ) : null;
  const describedBy = (path: string) => (shown[path] ? `${base}-${path}-error` : undefined);

  return (
    <>
      <h3 id={`${base}-title`}>Ediciones</h3>
      {payments.length > 0 && (
        <ul className="order-panel__list" aria-label="Pagos de ediciones">
          {payments.map((payment) => (
            <li key={payment.id} data-edit-payment={payment.status}>
              <p>
                <strong>{money(payment.amount)}</strong> · {PAYMENT_STATUSES[payment.status]}
                {payment.creditUsed > 0 && ` · ${money(payment.creditUsed)} tomados del saldo`}
              </p>
              <p className="order-panel__hint">
                {payment.paidAt
                  ? `Pagado el ${date(payment.paidAt)}`
                  : `Fecha límite: ${date(payment.expiresAt)}`}
              </p>
              {payment.status === "stuck" && (
                <button
                  type="button"
                  className="btn btn--style-secondary btn--size-small"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      "/payments/close",
                      { paymentId: payment.id },
                      "Pago cerrado sin cobrar. El pedido ya se puede enviar.",
                    )
                  }
                >
                  Dar por cerrado sin cobrar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {edits.length > 0 ? (
        <ul className="order-panel__list" aria-labelledby={`${base}-title`}>
          {edits.map((edit) => (
            <li key={edit.id} data-edit={edit.id}>
              <p>
                <strong>
                  {money(edit.totalBefore)} → {money(edit.totalAfter)}
                </strong>{" "}
                ({signed(edit.difference)}) · {EDIT_SETTLEMENTS[edit.settlement]}
              </p>
              {edit.address && <p>Dirección cambiada.</p>}
              {(edit.removed ?? []).length > 0 && (
                <p>
                  Quitado:{" "}
                  {(edit.removed ?? []).map((line) => `${line.quantity} × ${line.name}`).join(", ")}
                </p>
              )}
              {(edit.added ?? []).length > 0 && (
                <p>
                  Añadido:{" "}
                  {(edit.added ?? []).map((line) => `${line.quantity} × ${line.name}`).join(", ")}
                </p>
              )}
              <p className="order-panel__hint">
                {DATE_TIME.format(new Date(edit.createdAt))}
                {edit.createdBy ? ` · ${edit.createdBy}` : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="order-panel__hint">Sin ediciones.</p>
      )}

      {blocker ? (
        <p className="order-panel__hint" data-edit-blocked>
          {blocker}
        </p>
      ) : !editing ? (
        <div>
          <button
            type="button"
            className="btn btn--style-secondary btn--size-small"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            Editar el pedido
          </button>
        </div>
      ) : (
        <div className="order-panel__form" role="group" aria-labelledby={`${base}-form`}>
          <h4 id={`${base}-form`}>Editar el pedido</h4>
          <p className="order-panel__hint">
            Solo se cambia lo que no se ha enviado. Si el pedido sale más barato, la diferencia va
            al saldo a favor del cliente.
          </p>

          <fieldset className="order-panel__lines">
            <legend>Dirección de envío</legend>
            {ADDRESS_FIELDS.map((field) => {
              const id = `${base}-address-${field.key}`;
              const path = `address.${field.key}`;
              return (
                <div key={field.key} className="order-panel__field">
                  <label htmlFor={id}>
                    {field.label}
                    {field.required && <span aria-hidden="true"> *</span>}
                  </label>
                  <input
                    id={id}
                    onKeyDown={keepForm}
                    value={address[field.key]}
                    required={field.required}
                    aria-invalid={shown[path] ? true : undefined}
                    aria-describedby={describedBy(path)}
                    onChange={(event) =>
                      setAddressField({ ...address, [field.key]: event.target.value })
                    }
                  />
                  {error(path)}
                </div>
              );
            })}
          </fieldset>

          {/* F-060 D-11: a reservation only changes its address until its stock arrives. */}
          {order.status !== "reserved" && (
            <fieldset className="order-panel__lines">
              <legend>Quitar unidades</legend>
              {lines.filter(editableLine).map((line) => {
                const id = `${base}-remove-${line.id}`;
                return (
                  <div key={line.id} className="order-panel__field" data-edit-line={line.id}>
                    <label htmlFor={id}>Unidades de {line.name} que se quitan</label>
                    <input
                      id={id}
                      onKeyDown={keepForm}
                      type="number"
                      min={0}
                      max={line.quantity}
                      inputMode="numeric"
                      value={remove[line.id] ?? ""}
                      aria-describedby={`${id}-hint ${describedBy("remove") ?? ""}`.trim()}
                      onChange={(event) =>
                        setRemoveUnits({ ...remove, [line.id]: event.target.value })
                      }
                    />
                    <p id={`${id}-hint`} className="order-panel__hint">
                      En el pedido: {line.quantity} · {money(line.unitPrice)} cada una
                    </p>
                  </div>
                );
              })}
              {error("remove")}
            </fieldset>
          )}

          {order.status !== "reserved" && (
            <fieldset className="order-panel__lines">
              <legend>Añadir productos</legend>
              {add.map((row, index) => (
                <div key={index} className="order-panel__row" data-edit-add={index}>
                  <div className="order-panel__field">
                    <label htmlFor={`${base}-sku-${index}`}>SKU</label>
                    <input
                      id={`${base}-sku-${index}`}
                      onKeyDown={keepForm}
                      value={row.sku}
                      aria-describedby={describedBy("add")}
                      onChange={(event) =>
                        setAddRows(
                          add.map((item, at) =>
                            at === index ? { ...item, sku: event.target.value } : item,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="order-panel__field">
                    <label htmlFor={`${base}-quantity-${index}`}>Unidades</label>
                    <input
                      id={`${base}-quantity-${index}`}
                      onKeyDown={keepForm}
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={row.quantity}
                      onChange={(event) =>
                        setAddRows(
                          add.map((item, at) =>
                            at === index ? { ...item, quantity: event.target.value } : item,
                          ),
                        )
                      }
                    />
                  </div>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn btn--style-secondary btn--size-small"
                  onClick={() => setAddRows([...add, { sku: "", quantity: "" }])}
                >
                  Añadir otra fila
                </button>
              </div>
              {error("add")}
            </fieldset>
          )}

          <label className="order-panel__check">
            <input
              type="checkbox"
              onKeyDown={keepForm}
              checked={toCard}
              onChange={(event) => setCard(event.target.checked)}
            />
            <span>
              Devolver la diferencia a la tarjeta (desistimiento UE, a petición del cliente)
            </span>
          </label>

          {error("status")}
          {error("stripe")}

          {preview && (
            <div role="status" data-edit-preview className="order-panel__note">
              <p>
                Envío: {money(preview.plan.shippingBefore)} → {money(preview.plan.shippingAfter)}
              </p>
              <p>
                Total: {money(preview.plan.totalBefore)} → {money(preview.plan.totalAfter)} (
                {signed(preview.plan.difference)})
              </p>
              <p>{settlementText(preview.settlement)}</p>
            </div>
          )}

          <div className="order-panel__row">
            <button
              type="button"
              className="btn btn--style-secondary btn--size-small"
              disabled={busy || checking}
              onClick={() => void calculate()}
            >
              Calcular
            </button>
            <button
              type="button"
              className="btn btn--style-primary btn--size-small"
              disabled={busy || !preview}
              onClick={() => void confirm()}
            >
              Confirmar edición
            </button>
            <button
              type="button"
              className="btn btn--style-secondary btn--size-small"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setPreview(null);
                setPreviewErrors({});
                setAddress(addressOf(order));
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </>
  );
}
