"use client";

import { useConfig, useDocumentInfo } from "@payloadcms/ui";
import type { UIFieldClientComponent } from "payload";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";

import {
  STATUS_LABELS as EMAIL_STATUS_LABELS,
  TEMPLATE_LABELS,
  type EmailStatus,
  type TemplateId,
} from "@/domain/email/outbox";
import {
  CARRIER_MAX,
  LINE_STATUS_LABELS,
  NOTE_MAX,
  ORDER_STATUS_LABELS,
  TRACKING_MAX,
  URL_MAX,
  manualTransitions,
  type FieldError,
  type LineStatus,
  type OrderStatus,
} from "@/domain/orders/management";

import { ExchangePanel, type ExchangeOrder } from "./ExchangePanel";
import { EditPanel, type EditOrder } from "./EditPanel";
import { RefundPanel, type RefundOrder } from "./RefundPanel";

interface Line {
  id: string;
  name: string;
  sku?: string | null;
  kind: "product" | "packaging";
  quantity: number;
  unitPrice: number;
  originalPrice: number;
  status: LineStatus;
  promotionName?: string | null;
  variantId: number;
  refundedQuantity?: number | null;
  refundedAmount?: number | null;
}

interface Shipment {
  id: string;
  carrier: string;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  paidByShop?: boolean | null;
  lineIds?: string[] | null;
  shippedAt: string;
  deliveredAt?: string | null;
  createdBy?: string | null;
}

interface Order {
  id: number;
  number: string;
  /** F-060 CA-6: the order paid with the same payment. */
  linkedOrder?: number | null;
  kind?: "sale" | "reservation" | null;
  status: OrderStatus;
  createdAt: string;
  email: string;
  shippingName: string;
  addressLine1: string;
  addressLine2?: string | null;
  postalCode: string;
  city: string;
  state?: string | null;
  country: string;
  phone?: string | null;
  company?: string | null;
  vatId?: string | null;
  paymentMethod?: string | null;
  subtotal: number;
  discount: number;
  packagingAmount: number;
  shipping: number;
  total: number;
  refunded: number;
  lines?: Line[] | null;
  shipments?: Shipment[] | null;
  notes?: { id: string; text: string; author?: string | null; at: string }[] | null;
  history?:
    { id: string; from?: string | null; to: string; by?: string | null; at: string }[] | null;
  exchanges?: ExchangeOrder["exchanges"];
  refundStatus?: string | null;
  refunds?: RefundOrder["refunds"];
  edits?: EditOrder["edits"];
}

/** F-041 CA-6: an email of this order, as `GET /orders/:id/emails` lists it. */
interface OrderEmail {
  id: number;
  template: string;
  to: string;
  status: string;
  createdAt: string;
  sentAt?: string | null;
}

const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });
const money = (rappen: number) => CHF.format(rappen / 100);
const DATE_TIME = new Intl.DateTimeFormat("es-CH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
});
const when = (iso: string) => <time dateTime={iso}>{DATE_TIME.format(new Date(iso))}</time>;

const PAYMENT_METHODS: Record<string, string> = {
  card: "Tarjeta",
  twint: "TWINT",
  paypal: "PayPal",
  klarna: "Klarna",
  link: "Link",
  sepa_debit: "Adeudo SEPA",
};

const TRANSITION_LABELS: Partial<Record<OrderStatus, string>> = {
  preparing: "Pasar a «En preparación»",
  paid: "Volver a «Pagado»",
  delivered: "Marcar como entregado",
};

const CARRIERS = ["Die Post", "DHL", "DPD", "UPS", "Planzer"];

const statusLabel = (value: string | null | undefined) =>
  value && value in ORDER_STATUS_LABELS ? ORDER_STATUS_LABELS[value as OrderStatus] : (value ?? "");

type Errors = Record<string, string>;
const toErrors = (list: FieldError[] | undefined): Errors =>
  Object.fromEntries((list ?? []).map((error) => [error.path, error.message]));

async function fetchOrder(api: string, signal?: AbortSignal): Promise<Order> {
  const response = await fetch(`${api}?depth=0`, { credentials: "include", signal });
  if (!response.ok) throw new Error(`Order not read: ${response.status}`);
  return (await response.json()) as Order;
}

/** F-041 CA-6: best effort; the order stays usable if its emails cannot be read. */
async function fetchEmails(api: string, signal?: AbortSignal): Promise<OrderEmail[]> {
  const response = await fetch(`${api}/emails`, { credentials: "include", signal });
  if (!response.ok) return [];
  const answer = (await response.json()) as { emails?: OrderEmail[] };
  return answer.emails ?? [];
}

const templateLabel = (value: string) =>
  value in TEMPLATE_LABELS ? TEMPLATE_LABELS[value as TemplateId] : value;
const emailStatusLabel = (value: string) =>
  value in EMAIL_STATUS_LABELS ? EMAIL_STATUS_LABELS[value as EmailStatus] : value;

/** Our controls live inside Payload's document form: Enter must not submit that form. */
function onEnter(action: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      action();
    }
  };
}

function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be focusable
    <div className="order-panel__scroll" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

function TextField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  error?: string;
  required?: boolean;
  maxLength: number;
  type?: "text" | "url";
  list?: string;
}) {
  const errorId = `${props.id}-error`;
  return (
    <div className="order-panel__field">
      <label htmlFor={props.id}>
        {props.label}
        {props.required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        id={props.id}
        type={props.type ?? "text"}
        value={props.value}
        maxLength={props.maxLength}
        list={props.list}
        aria-required={props.required || undefined}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={onEnter(props.onEnter)}
      />
      {props.error && (
        <p id={errorId} className="order-panel__error">
          {props.error}
        </p>
      )}
    </div>
  );
}

/**
 * F-040: the admin's work on one order, above its data. State and its buttons (CA-2), lines with
 * the packaging standing out (CA-3), where it goes, how it was paid, parcels (CA-4, CA-5),
 * internal notes (CA-6) and who changed what (CA-3). Every action is an endpoint of the orders
 * collection; the panel reads the order again after each one.
 */
export const OrderPanel: UIFieldClientComponent = () => {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const api = `${config.routes.api}/orders/${String(id)}`;
  const base = useId();
  const [order, setOrder] = useState<Order | null>(null);
  const [emails, setEmails] = useState<OrderEmail[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [paidByShop, setPaidByShop] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (id === undefined) return;
    const controller = new AbortController();
    fetchOrder(api, controller.signal)
      .then(setOrder)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    fetchEmails(api, controller.signal)
      .then(setEmails)
      .catch(() => undefined);
    return () => controller.abort();
  }, [id, api]);

  /** One action: posts, shows what happened and reads the order again. */
  async function act(path: string, body: unknown, done: string): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    setErrors({});
    try {
      const response = await fetch(`${api}${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const answer = (await response.json().catch(() => ({}))) as { errors?: FieldError[] };
        setErrors(toErrors(answer.errors));
        setMessage({
          kind: "error",
          text:
            answer.errors?.map((error) => error.message).join(" ") ?? "No se ha podido guardar.",
        });
        return false;
      }
      setMessage({ kind: "ok", text: done });
      setOrder(await fetchOrder(api));
      // A shipment or a delivery has just queued its email.
      setEmails(await fetchEmails(api).catch(() => []));
      return true;
    } catch {
      setMessage({ kind: "error", text: "No se ha podido guardar. Inténtalo de nuevo." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (failed) {
    return (
      <p className="order-panel order-panel__error" role="alert">
        No se ha podido cargar el pedido. Recarga la página.
      </p>
    );
  }
  if (!order) {
    return (
      <p className="order-panel" role="status">
        Cargando el pedido…
      </p>
    );
  }

  const lines = order.lines ?? [];
  const shipments = order.shipments ?? [];
  const notes = order.notes ?? [];
  const products = lines.filter((line) => line.kind === "product");
  const packaging = lines.filter((line) => line.kind === "packaging");
  const shippable = products.filter((line) => line.status === "allocated");
  const canShip = shippable.length > 0 && ["paid", "preparing", "exchange"].includes(order.status);
  const selected = chosen ?? new Set(shippable.map((line) => line.id));
  const transitions = manualTransitions({
    status: order.status,
    lines,
    shipments: shipments.map((shipment) => ({
      id: shipment.id,
      deliveredAt: shipment.deliveredAt ?? null,
    })),
  });
  const lineName = new Map(lines.map((line) => [line.id, line.name]));
  const history =
    order.history && order.history.length > 0
      ? order.history
      : // Orders older than this panel: their creation is all the history there is.
        [{ id: "created", from: null, to: "paid", by: null, at: order.createdAt }];
  const address = [
    order.shippingName,
    order.company,
    order.addressLine1,
    order.addressLine2,
    `${order.postalCode} ${order.city}`,
    order.state,
    order.country,
  ].filter((part): part is string => Boolean(part));

  async function ship() {
    const ok = await act(
      "/shipments",
      { carrier, trackingNumber, trackingUrl, paidByShop, lineIds: [...selected] },
      "Envío registrado.",
    );
    if (ok) {
      setChosen(null);
      setCarrier("");
      setTrackingNumber("");
      setTrackingUrl("");
      setPaidByShop(false);
    }
  }

  async function addNote() {
    if (await act("/notes", { text: note }, "Nota guardada.")) setNote("");
  }

  const toggle = (lineId: string) => {
    const next = new Set(selected);
    if (next.has(lineId)) next.delete(lineId);
    else next.add(lineId);
    setChosen(next);
  };

  return (
    <section className="order-panel" aria-labelledby={`${base}-title`}>
      <header className="order-panel__header">
        <div>
          <h2 id={`${base}-title`} className="order-panel__title">
            Pedido {order.number}
          </h2>
          <p className="order-panel__state">
            Estado:{" "}
            <strong data-order-status={order.status}>{ORDER_STATUS_LABELS[order.status]}</strong>
            {" · "}
            {when(order.createdAt)}
          </p>
          {order.linkedOrder && (
            // F-040 CA-11.
            <p className="order-panel__state">
              <a href={`/admin/collections/orders/${order.linkedOrder}`} data-linked-order>
                {order.kind === "reservation"
                  ? "Ver el pedido de lo disponible, pagado a la vez"
                  : "Ver la reserva pagada a la vez"}
              </a>
            </p>
          )}
        </div>
        <div className="order-panel__actions">
          {transitions.map((to) => (
            <button
              key={to}
              type="button"
              className={`btn btn--size-small ${to === "paid" ? "btn--style-secondary" : "btn--style-primary"}`}
              disabled={busy}
              onClick={() =>
                void act("/status", { to }, `El pedido está «${ORDER_STATUS_LABELS[to]}».`)
              }
            >
              {TRANSITION_LABELS[to]}
            </button>
          ))}
          <a
            className="btn btn--style-secondary btn--size-small"
            href={`${api}/packing-slip`}
            target="_blank"
            rel="noreferrer"
          >
            Albarán para imprimir
          </a>
        </div>
      </header>
      <p
        className={`order-panel__message${message?.kind === "error" ? "order-panel__error" : ""}`}
        role={message?.kind === "error" ? "alert" : "status"}
      >
        {message?.text}
      </p>

      {packaging.map((line) => (
        <p key={line.id} className="order-panel__packaging">
          Packaging: <strong>{line.name}</strong>
          {line.quantity > 1 ? ` × ${line.quantity}` : ""}
          {line.status === "refunded" ? " (sin stock, reembolsado)" : ""}
        </p>
      ))}

      <h3>Líneas</h3>
      <Scroll label="Líneas del pedido">
        <table>
          <thead>
            <tr>
              <th scope="col">Cant.</th>
              <th scope="col">Producto</th>
              <th scope="col">SKU</th>
              <th scope="col">Precio</th>
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody>
            {products.map((line) => (
              <tr key={line.id}>
                <td>{line.quantity}</td>
                <td>
                  {line.name}
                  {line.promotionName ? ` (${line.promotionName})` : ""}
                </td>
                <td>{line.sku || "—"}</td>
                <td>{money(line.unitPrice)}</td>
                <td>{LINE_STATUS_LABELS[line.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="order-panel__totals">
        Subtotal {money(order.subtotal)}
        {order.discount > 0 ? ` · Descuentos −${money(order.discount)}` : ""}
        {order.packagingAmount > 0 ? ` · Packaging ${money(order.packagingAmount)}` : ""}
        {` · Envío ${money(order.shipping)} · `}
        <strong>Total {money(order.total)}</strong>
        {order.refunded > 0 ? ` · Reembolsado ${money(order.refunded)}` : ""}
      </p>

      <div className="order-panel__columns">
        <div>
          <h3>Enviar a</h3>
          <address>
            {address.map((part, index) => (
              <span key={index}>
                {part}
                <br />
              </span>
            ))}
          </address>
          {order.vatId && <p>IVA / UID: {order.vatId}</p>}
        </div>
        <div>
          <h3>Cliente y pago</h3>
          <p>
            <a href={`mailto:${order.email}`}>{order.email}</a>
          </p>
          {order.phone && <p>Teléfono: {order.phone}</p>}
          <p>
            Método de pago:{" "}
            {order.paymentMethod
              ? (PAYMENT_METHODS[order.paymentMethod] ?? order.paymentMethod)
              : "—"}
          </p>
        </div>
      </div>

      <h3>Envíos</h3>
      {shipments.length === 0 && <p>Todavía no ha salido nada.</p>}
      <ul className="order-panel__list">
        {shipments.map((shipment, index) => (
          <li key={shipment.id} data-shipment={shipment.id}>
            <p>
              <strong>
                Envío {index + 1}: {shipment.carrier}
              </strong>
              {shipment.trackingNumber ? ` · Seguimiento ${shipment.trackingNumber}` : ""}
              {shipment.paidByShop ? " · Lo paga la tienda" : ""}
            </p>
            {shipment.trackingUrl && (
              <p>
                <a href={shipment.trackingUrl} target="_blank" rel="noreferrer">
                  Ver el seguimiento (envío {index + 1})
                </a>
              </p>
            )}
            <p>
              {(shipment.lineIds ?? []).length === 0
                ? "Sustitución de un cambio"
                : (shipment.lineIds ?? []).map((lineId) => lineName.get(lineId) ?? "—").join(", ")}
            </p>
            <p>
              Enviado {when(shipment.shippedAt)}
              {shipment.createdBy ? ` por ${shipment.createdBy}` : ""}
              {shipment.deliveredAt ? " · Entregado " : ""}
              {shipment.deliveredAt && when(shipment.deliveredAt)}
            </p>
            {!shipment.deliveredAt && (
              <button
                type="button"
                className="btn btn--style-secondary btn--size-small"
                disabled={busy}
                onClick={() =>
                  void act(
                    `/shipments/${shipment.id}/delivered`,
                    {},
                    `Envío ${index + 1} entregado.`,
                  )
                }
              >
                Marcar el envío {index + 1} como entregado
              </button>
            )}
          </li>
        ))}
      </ul>

      {canShip && (
        <div className="order-panel__form" role="group" aria-labelledby={`${base}-ship`}>
          <h4 id={`${base}-ship`}>Registrar un envío</h4>
          <fieldset
            aria-describedby={errors.lineIds ? `${base}-lines-error` : undefined}
            className="order-panel__lines"
          >
            <legend>Qué va en el paquete</legend>
            {shippable.map((line) => (
              <label key={line.id} className="order-panel__check">
                <input
                  type="checkbox"
                  checked={selected.has(line.id)}
                  onChange={() => toggle(line.id)}
                />
                <span>
                  {line.quantity} × {line.name}
                </span>
              </label>
            ))}
            {errors.lineIds && (
              <p id={`${base}-lines-error`} className="order-panel__error">
                {errors.lineIds}
              </p>
            )}
          </fieldset>
          <div className="order-panel__row">
            <TextField
              id={`${base}-carrier`}
              label="Transportista"
              value={carrier}
              onChange={setCarrier}
              onEnter={() => void ship()}
              error={errors.carrier}
              maxLength={CARRIER_MAX}
              list={`${base}-carriers`}
              required
            />
            <datalist id={`${base}-carriers`}>
              {CARRIERS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <TextField
              id={`${base}-tracking`}
              label="Número de seguimiento"
              value={trackingNumber}
              onChange={setTrackingNumber}
              onEnter={() => void ship()}
              error={errors.trackingNumber}
              maxLength={TRACKING_MAX}
            />
            <TextField
              id={`${base}-url`}
              label="Enlace de seguimiento"
              type="url"
              value={trackingUrl}
              onChange={setTrackingUrl}
              onEnter={() => void ship()}
              error={errors.trackingUrl}
              maxLength={URL_MAX}
            />
          </div>
          <label className="order-panel__check">
            <input
              type="checkbox"
              checked={paidByShop}
              onChange={(event) => setPaidByShop(event.target.checked)}
            />
            <span>Este envío lo paga la tienda</span>
          </label>
          <div>
            <button
              type="button"
              className="btn btn--style-primary btn--size-small"
              disabled={busy}
              onClick={() => void ship()}
            >
              Registrar el envío
            </button>
          </div>
        </div>
      )}

      <EditPanel order={order} api={api} busy={busy} errors={errors} act={act} />

      <ExchangePanel order={order} busy={busy} errors={errors} act={act} />

      <RefundPanel
        order={order}
        busy={busy}
        errors={errors}
        act={act}
        lotsApi={`${config.routes.api}/lots`}
      />

      <h3>Notas internas</h3>
      <p className="order-panel__hint">El cliente no las ve.</p>
      <ul className="order-panel__list">
        {notes.map((entry) => (
          <li key={entry.id}>
            <p className="order-panel__note">{entry.text}</p>
            <p className="order-panel__hint">
              {entry.author ?? "Sistema"} · {when(entry.at)}
            </p>
          </li>
        ))}
      </ul>
      <div className="order-panel__form">
        <div className="order-panel__field">
          <label htmlFor={`${base}-note`}>Nota nueva</label>
          <textarea
            id={`${base}-note`}
            rows={3}
            value={note}
            maxLength={NOTE_MAX}
            aria-invalid={errors.text ? true : undefined}
            aria-describedby={errors.text ? `${base}-note-error` : undefined}
            onChange={(event) => setNote(event.target.value)}
          />
          {errors.text && (
            <p id={`${base}-note-error`} className="order-panel__error">
              {errors.text}
            </p>
          )}
        </div>
        <div>
          <button
            type="button"
            className="btn btn--style-secondary btn--size-small"
            disabled={busy}
            onClick={() => void addNote()}
          >
            Añadir la nota
          </button>
        </div>
      </div>

      <h3>Emails enviados</h3>
      <p className="order-panel__hint">
        Lo que ha recibido el cliente (y la tienda) por este pedido. Abre un email para verlo o
        reenviarlo.
      </p>
      {emails.length === 0 ? (
        <p>Este pedido todavía no tiene emails.</p>
      ) : (
        <Scroll label="Emails del pedido">
          <table data-order-emails>
            <thead>
              <tr>
                <th scope="col">Email</th>
                <th scope="col">Para</th>
                <th scope="col">Estado</th>
                <th scope="col">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {emails.map((email) => (
                <tr key={email.id} data-template={email.template}>
                  <td>
                    <a href={`${config.routes.admin}/collections/emails/${email.id}`}>
                      {templateLabel(email.template)}
                    </a>
                  </td>
                  <td>{email.to}</td>
                  <td>{emailStatusLabel(email.status)}</td>
                  <td>{when(email.sentAt ?? email.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}

      <h3>Historial de estados</h3>
      <ol className="order-panel__list order-panel__history">
        {history.map((entry) => (
          <li key={entry.id}>
            {when(entry.at)} · {entry.from ? `${statusLabel(entry.from)} → ` : ""}
            <strong>{statusLabel(entry.to)}</strong> · {entry.by ?? "Sistema (pago)"}
          </li>
        ))}
      </ol>
    </section>
  );
};
