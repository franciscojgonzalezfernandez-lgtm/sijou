"use client";

import { useConfig, useDocumentInfo } from "@payloadcms/ui";
import type { UIFieldClientComponent } from "payload";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { zurichToUtc } from "@/domain/catalog/zurich-time";
import { type Lot, zurichToday } from "@/domain/stock/lots";
import {
  defaultLot,
  defaultReason,
  type Direction,
  lotTone,
  type Move,
  moveErrors,
  moveReasons,
  moveRequest,
  NEW_LOT,
  stockSummary,
  stockTone,
} from "@/domain/stock/move";
import {
  type FieldError,
  REASONS,
  REFERENCES,
  type Reason,
  type Reference,
} from "@/domain/stock/movements";

import { AdminIcon } from "./icons";

interface PanelLot extends Lot {
  quantityInitial: number;
}

interface Movement {
  id: number;
  at: string;
  lotId: number | null;
  lotCode: string | null;
  delta: number;
  quantityAfter: number;
  reason: Reason;
  refType: Reference;
  refId: string | null;
  comment: string | null;
  actorEmail: string | null;
}

interface Page {
  docs: Movement[];
  page: number;
  totalPages: number;
  totalDocs: number;
}

const DATE_TIME = new Intl.DateTimeFormat("es-CH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Zurich",
});
const DAY = new Intl.DateTimeFormat("es-CH", { dateStyle: "short", timeZone: "UTC" });

const formatDay = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
const units = (n: number) => `${n} ${n === 1 ? "unidad" : "unidades"}`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** A horizontally scrollable table that never widens the page (WCAG 1.4.10), keyboard-reachable. */
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be focusable
    <div className="stock-panel__scroll" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

interface FieldProps {
  id: string;
  label: string;
  error?: string;
  required?: boolean;
  hint?: string;
  /** Enter runs this form's action instead of saving the variant. */
  onEnter?: () => void;
  children: (props: {
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
    id: string;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
    "aria-required"?: boolean;
  }) => ReactNode;
}

function Field({ id, label, error, required, hint, onEnter: action, children }: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={`stock-panel__field${error ? "stock-panel__field--error" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
        "aria-required": required || undefined,
        onKeyDown: action ? onEnter(action) : undefined,
      })}
      {hint && (
        <p id={`${id}-hint`} className="stock-panel__hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="stock-panel__error">
          {error}
        </p>
      )}
    </div>
  );
}

type Errors = Record<string, string>;

interface Thresholds {
  lowStock: number;
  expiryWarningDays: number;
}

/** Until the endpoint answers: the defaults of Configuración (F-018). */
const DEFAULT_THRESHOLDS: Thresholds = { lowStock: 5, expiryWarningDays: 30 };

const EMPTY_MOVE: Move = {
  direction: "add",
  lot: NEW_LOT,
  quantity: "",
  code: "",
  expiresAt: "",
  reason: defaultReason("add"),
  comment: "",
};

const TONE = { out: "bad", low: "warn", ok: "ok" } as const;

/** Our own forms live inside Payload's document form: Enter must not save the variant. */
function onEnter(action: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      action();
    }
  };
}

/**
 * The Stock block of a variant (F-013 CA-7, F-019): coloured totals, lots in FEFO order with
 * one-click add/remove, one «Mover stock» form and the filterable history (F-013 HU-3). Every
 * write goes through the F-013 stock endpoints, which run in a transaction and log the movement.
 */
export const StockPanel: UIFieldClientComponent = () => {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const api = config.routes.api;
  const uid = useId();
  const variantId = typeof id === "number" ? id : Number(id);

  const [lots, setLots] = useState<PanelLot[] | null>(null);
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS);
  const [history, setHistory] = useState<Page | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const [move, setMove] = useState<Move>(EMPTY_MOVE);
  const [errors, setErrors] = useState<Errors>({});
  const [confirmExpired, setConfirmExpired] = useState(false);

  const [filters, setFilters] = useState({ lot: "", reason: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  /** Bumped after every write, so the lots and the history load again. */
  const [version, setVersion] = useState(0);
  const valid = Number.isFinite(variantId);

  /** After render: focus this element, or the first invalid field inside it. */
  const pendingFocus = useRef<{ id: string; firstError: boolean } | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const element = document.getElementById(target.id);
    const focus = target.firstError
      ? element?.querySelector<HTMLElement>('[aria-invalid="true"]')
      : element;
    focus?.focus();
  });

  useEffect(() => {
    if (!valid) return;
    let live = true;
    void fetch(`${api}/lots/of/${variantId}`, { credentials: "include" })
      .then((response) =>
        response.ok
          ? (response.json() as Promise<{ lots: PanelLot[]; thresholds?: Thresholds }>)
          : null,
      )
      .then((json) => {
        if (!live || !json) return;
        setLots(json.lots);
        if (json.thresholds) setThresholds(json.thresholds);
      });
    return () => {
      live = false;
    };
  }, [api, variantId, valid, version]);

  useEffect(() => {
    if (!valid) return;
    const query = new URLSearchParams({
      "where[variantId][equals]": String(variantId),
      sort: "-at",
      limit: "25",
      page: String(page),
      depth: "0",
    });
    if (filters.lot) query.set("where[lotId][equals]", filters.lot);
    if (filters.reason) query.set("where[reason][equals]", filters.reason);
    if (filters.from) {
      query.set("where[at][greater_than_equal]", zurichToUtc(`${filters.from}T00:00`) ?? "");
    }
    if (filters.to) {
      query.set("where[at][less_than]", zurichToUtc(`${nextDay(filters.to)}T00:00`) ?? "");
    }
    let live = true;
    void fetch(`${api}/stock-movements?${query.toString()}`, { credentials: "include" })
      .then((response) => (response.ok ? (response.json() as Promise<Page>) : null))
      .then((json) => {
        if (live && json) setHistory(json);
      });
    return () => {
      live = false;
    };
  }, [api, variantId, valid, page, filters, version]);

  // F-062 CA-5: a link to `#stock` arrives before the document form has drawn the block.
  const loaded = lots !== null;
  useEffect(() => {
    if (loaded && window.location.hash === "#stock") {
      document.getElementById("stock")?.scrollIntoView();
    }
  }, [loaded]);

  if (!valid) {
    return (
      <section className="stock-panel" aria-labelledby={`${uid}-title`}>
        <h3 id={`${uid}-title`}>Stock</h3>
        <p>Guarda la variante para registrar su stock.</p>
      </section>
    );
  }

  const today = zurichToday();
  const formId = `${uid}-move`;
  const quantityId = `${uid}-quantity`;
  const newLot = move.lot === NEW_LOT;
  const canRemove = Boolean(lots?.some((lot) => lot.quantityAvailable > 0));
  const reasons = moveReasons(move.direction, newLot);
  const summary = stockSummary(lots ?? [], today, thresholds.expiryWarningDays);
  const codeOf = (lotId: string) => lots?.find((l) => String(l.id) === lotId)?.code ?? "";

  /** Puts the form in a mode (and optionally on a lot), keeping the typed quantity. */
  function choose(direction: Direction, lot?: string) {
    setMove({
      ...EMPTY_MOVE,
      quantity: move.quantity,
      direction,
      lot: lot ?? defaultLot(direction, lots ?? [], today),
      reason: defaultReason(direction),
    });
    setErrors({});
    setConfirmExpired(false);
  }

  function fromRow(direction: Direction, lotId: number) {
    choose(direction, String(lotId));
    pendingFocus.current = { id: quantityId, firstError: false };
  }

  function refuse(list: Errors, message: string) {
    setErrors(list);
    setStatus(message);
    pendingFocus.current = { id: formId, firstError: true };
  }

  async function save() {
    const expired = newLot && move.expiresAt !== "" && move.expiresAt < today;
    const request = moveRequest(move, variantId);
    if (!request.ok) {
      refuse(moveErrors(request.errors), "No se ha guardado: revisa los campos marcados.");
      return;
    }
    if (expired && !confirmExpired) {
      setConfirmExpired(true);
      setStatus(
        "Este lote ya está caducado: se registrará, pero no se venderá. Confirma para seguir.",
      );
      return;
    }
    setBusy(true);
    const response = await fetch(`${api}/lots${request.path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request.body),
    });
    const json = (await response.json().catch(() => ({}))) as {
      errors?: FieldError[];
      onOffer?: boolean;
    };
    setBusy(false);
    if (!response.ok) {
      refuse(moveErrors(json.errors), "No se ha guardado: revisa los campos marcados.");
      return;
    }
    const quantity = Number(move.quantity);
    if (newLot) {
      setStatus(
        `Lote ${move.code.trim()} registrado con ${units(quantity)}${
          expired
            ? ", caducado: no se venderá"
            : json.onOffer
              ? ". Caduca pronto: entra directamente en Ofertas"
              : ""
        }.`,
      );
      setMove(EMPTY_MOVE);
    } else {
      const code = codeOf(move.lot);
      setStatus(
        move.direction === "add"
          ? `Añadidas ${units(quantity)} al lote ${code}.`
          : `Quitadas ${units(quantity)} del lote ${code}.`,
      );
      setMove({ ...move, quantity: "", comment: "", reason: defaultReason(move.direction) });
    }
    setErrors({});
    setConfirmExpired(false);
    setVersion((v) => v + 1);
  }

  const onSave = () => void save();
  const ignoreEnter = () => undefined;
  const availableTone = TONE[stockTone(summary.available, thresholds.lowStock)];

  return (
    <section className="stock-panel" aria-labelledby={`${uid}-title`} id="stock">
      <h3 id={`${uid}-title`}>Stock</h3>

      <ul className="stock-panel__kpis" aria-label="Resumen del stock">
        <li className={`stock-kpi stock-kpi--${availableTone}`}>
          <AdminIcon name="box" />
          <span className="stock-kpi__value">{lots ? summary.available : "…"}</span>
          <span className="stock-kpi__label">
            Disponible
            {availableTone === "bad" && " · Agotado"}
            {availableTone === "warn" && " · Stock bajo"}
          </span>
        </li>
        {summary.expired > 0 && (
          <li className="stock-kpi stock-kpi--bad">
            <AdminIcon name="alert" />
            <span className="stock-kpi__value">{summary.expired}</span>
            <span className="stock-kpi__label">Caducado, no se vende</span>
          </li>
        )}
        {summary.offer > 0 && (
          <li className="stock-kpi stock-kpi--warn">
            <AdminIcon name="tag" />
            <span className="stock-kpi__value">{summary.offer}</span>
            <span className="stock-kpi__label">En Ofertas</span>
          </li>
        )}
        {summary.soon > 0 && (
          <li className="stock-kpi stock-kpi--warn">
            <AdminIcon name="clock" />
            <span className="stock-kpi__value">{summary.soon}</span>
            <span className="stock-kpi__label">
              Caduca en {thresholds.expiryWarningDays} días o menos
            </span>
          </li>
        )}
        <li className="stock-kpi stock-kpi--neutral">
          <AdminIcon name="layers" />
          <span className="stock-kpi__value">{lots ? summary.lots : "…"}</span>
          <span className="stock-kpi__label">
            {summary.lots === 1 ? "Lote" : "Lotes"} con unidades
          </span>
        </li>
      </ul>

      <div role="status" className="stock-panel__status">
        {status}
      </div>

      <h4>Lotes</h4>
      {lots && lots.length === 0 && <p>Esta variante todavía no tiene lotes.</p>}
      {lots && lots.length > 0 && (
        <Scroll label="Lotes">
          <table className="stock-panel__table">
            <caption>Lotes, en el orden en que se venden (primero el que caduca antes)</caption>
            <thead>
              <tr>
                <th scope="col">Lote</th>
                <th scope="col">Caducidad</th>
                <th scope="col">Disponible</th>
                <th scope="col">Inicial</th>
                <th scope="col">Entrada</th>
                <th scope="col">Mover</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => {
                const tone = lotTone(lot, today, thresholds.expiryWarningDays);
                return (
                  <tr key={lot.id}>
                    <th scope="row">{lot.code}</th>
                    <td>
                      {lot.expiresAt ? formatDay(lot.expiresAt) : "Sin caducidad"}
                      {tone === "expired" && (
                        <span className="stock-chip stock-chip--bad">
                          <AdminIcon name="alert" />
                          Caducado
                        </span>
                      )}
                      {tone !== "expired" && lot.onOffer && (
                        <span className="stock-chip stock-chip--warn">
                          <AdminIcon name="tag" />
                          En Ofertas
                        </span>
                      )}
                      {tone === "soon" && (
                        <span className="stock-chip stock-chip--warn">
                          <AdminIcon name="clock" />
                          Caduca pronto
                        </span>
                      )}
                    </td>
                    <td>{lot.quantityAvailable}</td>
                    <td>{lot.quantityInitial}</td>
                    <td>{DATE_TIME.format(new Date(lot.receivedAt))}</td>
                    <td>
                      <span className="stock-panel__row-actions">
                        <button
                          type="button"
                          className="stock-panel__icon-button stock-panel__icon-button--add"
                          aria-label={`Añadir a ${lot.code}`}
                          title={`Añadir a ${lot.code}`}
                          onClick={() => fromRow("add", lot.id)}
                        >
                          <AdminIcon name="plus" />
                        </button>
                        <button
                          type="button"
                          className="stock-panel__icon-button stock-panel__icon-button--remove"
                          aria-label={`Quitar de ${lot.code}`}
                          title={`Quitar de ${lot.code}`}
                          disabled={lot.quantityAvailable <= 0}
                          onClick={() => fromRow("remove", lot.id)}
                        >
                          <AdminIcon name="minus" />
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      )}

      <fieldset id={formId} className={`stock-move stock-move--${move.direction}`}>
        <legend>Mover stock</legend>
        <fieldset className="stock-move__direction">
          <legend>¿Qué quieres hacer?</legend>
          <label className="stock-move__option stock-move__option--add">
            <input
              type="radio"
              name={`${uid}-direction`}
              value="add"
              checked={move.direction === "add"}
              onChange={() => choose("add")}
            />
            <AdminIcon name="plus" />
            Añadir
          </label>
          <label
            className={`stock-move__option stock-move__option--remove${
              canRemove ? "" : "stock-move__option--disabled"
            }`}
          >
            <input
              type="radio"
              name={`${uid}-direction`}
              value="remove"
              checked={move.direction === "remove"}
              disabled={!canRemove}
              aria-describedby={canRemove ? undefined : `${uid}-no-stock`}
              onChange={() => choose("remove")}
            />
            <AdminIcon name="minus" />
            Quitar
          </label>
          {!canRemove && lots && (
            <p id={`${uid}-no-stock`} className="stock-panel__hint">
              Todavía no hay stock que quitar.
            </p>
          )}
        </fieldset>

        <div className="stock-move__fields">
          <Field id={`${uid}-lot`} onEnter={onSave} label="Lote" required error={errors.lot}>
            {(props) => (
              <select
                {...props}
                value={move.lot}
                onChange={(e) => {
                  setMove({ ...move, lot: e.target.value, reason: defaultReason(move.direction) });
                  setConfirmExpired(false);
                }}
              >
                {move.direction === "add" ? (
                  <option value={NEW_LOT}>Lote nuevo</option>
                ) : (
                  <option value="">Elige un lote</option>
                )}
                {lots?.map((lot) => (
                  <option
                    key={lot.id}
                    value={lot.id}
                    disabled={move.direction === "remove" && lot.quantityAvailable <= 0}
                  >
                    {lot.code} ({units(lot.quantityAvailable)})
                  </option>
                ))}
              </select>
            )}
          </Field>

          {newLot && (
            <>
              <Field
                id={`${uid}-code`}
                onEnter={onSave}
                label="Código de lote"
                required
                error={errors.code}
              >
                {(props) => (
                  <input
                    {...props}
                    type="text"
                    autoComplete="off"
                    value={move.code}
                    onChange={(e) => setMove({ ...move, code: e.target.value })}
                  />
                )}
              </Field>
              <Field
                id={`${uid}-expires`}
                onEnter={onSave}
                label="Caducidad"
                hint="Opcional. Se vende hasta ese día incluido."
                error={errors.expiresAt}
              >
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    value={move.expiresAt}
                    onChange={(e) => {
                      setMove({ ...move, expiresAt: e.target.value });
                      setConfirmExpired(false);
                    }}
                  />
                )}
              </Field>
            </>
          )}

          <Field
            id={quantityId}
            onEnter={onSave}
            label="Cantidad"
            required
            hint={move.direction === "add" ? "Unidades que entran." : "Unidades que salen."}
            error={errors.quantity}
          >
            {(props) => (
              <input
                {...props}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={move.quantity}
                onChange={(e) => setMove({ ...move, quantity: e.target.value })}
              />
            )}
          </Field>

          {!newLot && (
            <>
              <Field
                id={`${uid}-reason`}
                onEnter={onSave}
                label="Motivo"
                required
                error={errors.reason}
              >
                {(props) => (
                  <select
                    {...props}
                    value={move.reason}
                    onChange={(e) => setMove({ ...move, reason: e.target.value })}
                  >
                    {move.direction === "remove" && <option value="">Elige un motivo</option>}
                    {reasons.map((reason) => (
                      <option key={reason} value={reason}>
                        {REASONS[reason]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                id={`${uid}-comment`}
                onEnter={onSave}
                label="Comentario"
                required={move.reason === "other"}
                hint="Obligatorio con el motivo «Otro»."
                error={errors.comment}
              >
                {(props) => (
                  <textarea
                    {...props}
                    rows={2}
                    value={move.comment}
                    onChange={(e) => setMove({ ...move, comment: e.target.value })}
                  />
                )}
              </Field>
            </>
          )}
        </div>

        <button
          type="button"
          className="btn btn--style-primary stock-move__submit"
          disabled={busy}
          onClick={onSave}
        >
          <AdminIcon name={move.direction === "add" ? "plus" : "minus"} />
          {confirmExpired
            ? "Registrar igualmente"
            : move.direction === "add"
              ? "Añadir al stock"
              : "Quitar del stock"}
        </button>
      </fieldset>

      <h4>Historial</h4>
      <fieldset className="stock-panel__filters">
        <legend>Filtrar el historial</legend>
        <Field id={`${uid}-f-lot`} onEnter={ignoreEnter} label="Lote">
          {(props) => (
            <select
              {...props}
              value={filters.lot}
              onChange={(e) => {
                setFilters({ ...filters, lot: e.target.value });
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              {lots?.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.code}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id={`${uid}-f-reason`} onEnter={ignoreEnter} label="Motivo">
          {(props) => (
            <select
              {...props}
              value={filters.reason}
              onChange={(e) => {
                setFilters({ ...filters, reason: e.target.value });
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              {(Object.keys(REASONS) as Reason[]).map((reason) => (
                <option key={reason} value={reason}>
                  {REASONS[reason]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field id={`${uid}-f-from`} onEnter={ignoreEnter} label="Desde">
          {(props) => (
            <input
              {...props}
              type="date"
              value={filters.from}
              onChange={(e) => {
                setFilters({ ...filters, from: e.target.value });
                setPage(1);
              }}
            />
          )}
        </Field>
        <Field id={`${uid}-f-to`} onEnter={ignoreEnter} label="Hasta">
          {(props) => (
            <input
              {...props}
              type="date"
              value={filters.to}
              onChange={(e) => {
                setFilters({ ...filters, to: e.target.value });
                setPage(1);
              }}
            />
          )}
        </Field>
      </fieldset>

      {history && history.totalDocs === 0 && <p>No hay movimientos con estos filtros.</p>}
      {history && history.totalDocs > 0 && (
        <>
          <Scroll label="Historial de movimientos">
            <table className="stock-panel__table">
              <caption>Movimientos, del más reciente al más antiguo</caption>
              <thead>
                <tr>
                  <th scope="col">Fecha</th>
                  <th scope="col">Lote</th>
                  <th scope="col">Cantidad</th>
                  <th scope="col">Queda</th>
                  <th scope="col">Motivo</th>
                  <th scope="col">Referencia</th>
                  <th scope="col">Quién</th>
                </tr>
              </thead>
              <tbody>
                {history.docs.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <time dateTime={m.at}>{DATE_TIME.format(new Date(m.at))}</time>
                    </td>
                    <td>{m.lotCode ?? "—"}</td>
                    <td>{signed(m.delta)}</td>
                    <td>{m.quantityAfter}</td>
                    <td>
                      {REASONS[m.reason]}
                      {m.comment && <span className="stock-panel__comment">: {m.comment}</span>}
                    </td>
                    <td>
                      {REFERENCES[m.refType]}
                      {m.refType === "order" && m.refId ? ` ${m.refId}` : ""}
                    </td>
                    <td>{m.actorEmail ?? "Sistema"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          {history.totalPages > 1 && (
            <nav className="stock-panel__pages" aria-label="Páginas del historial">
              <button
                type="button"
                className="btn btn--style-secondary btn--size-small"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Anterior
              </button>
              <span>
                Página {history.page} de {history.totalPages}
              </span>
              <button
                type="button"
                className="btn btn--style-secondary btn--size-small"
                disabled={page >= history.totalPages}
                onClick={() => setPage(page + 1)}
              >
                Siguiente
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
};
