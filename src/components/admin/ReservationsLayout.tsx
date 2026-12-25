import { DefaultTemplate } from "@payloadcms/next/templates";
import { Gutter, SetStepNav } from "@payloadcms/ui";
import { redirect } from "next/navigation";
import type { AdminViewServerProps } from "payload";
import type { ReactNode } from "react";

import type { ReservationDue } from "@/domain/orders/reservations";

import { AdminIcon } from "./icons";

export const RESERVATIONS_PATH = "/admin/reservas";

const DAY = new Intl.DateTimeFormat("es-CH", { dateStyle: "short", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("es-CH", { dateStyle: "short", timeZone: "Europe/Zurich" });

/** A calendar day (`YYYY-MM-DD`). */
export const formatDay = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
export const formatDate = (iso: string) => DATE.format(new Date(iso));

/**
 * F-062 D-7: Payload serves custom views to anyone, signed in or not. Every view calls this
 * before it reads anything.
 */
export function requireAdmin({ initPageResult }: AdminViewServerProps, path: string): void {
  if (initPageResult.req.user && initPageResult.permissions.canAccessAdmin) return;
  redirect(`/admin/login?redirect=${encodeURIComponent(path)}`);
}

/** The panel's own frame (menu, breadcrumb) around a reservations view. */
export function ReservationsLayout({
  view,
  title,
  parent,
  children,
}: {
  view: AdminViewServerProps;
  title: string;
  parent?: { label: string; url: string };
  children: ReactNode;
}) {
  const { initPageResult, params, searchParams } = view;
  const { req, locale, permissions, visibleEntities } = initPageResult;
  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={visibleEntities}
    >
      <SetStepNav nav={[...(parent ? [parent] : []), { label: title }]} />
      <Gutter className="reservations">
        <h1>{title}</h1>
        {children}
      </Gutter>
    </DefaultTemplate>
  );
}

const DUE = {
  overdue: { tone: "bad", icon: "alert", text: "Vencida" },
  atRisk: { tone: "warn", icon: "clock", text: "En riesgo" },
} as const;

/** CA-4: text and icon, never only the colour. Nothing while there is time. */
export function DueBadge({ due }: { due: ReservationDue }) {
  if (due === "onTime") return null;
  const look = DUE[due];
  return (
    <span className={`stock-chip stock-chip--${look.tone}`} data-due={due}>
      <AdminIcon name={look.icon} />
      {look.text}
    </span>
  );
}

/** One figure of a card. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** CA-5: the variant's Stock block, where a new lot serves the queue (F-060 CA-9). */
export const lotLink = (variantId: number) => `/admin/collections/variants/${variantId}#stock`;
