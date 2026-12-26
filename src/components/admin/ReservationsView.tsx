import { Link } from "@payloadcms/ui";
import type { AdminViewServerProps } from "payload";

import { type DemandSort, demandSort } from "@/domain/orders/reservations";
import { reservationDemand } from "@/lib/reservation-panel";
import { getSettings } from "@/lib/settings";

import {
  DueBadge,
  Fact,
  formatDate,
  formatDay,
  lotLink,
  requireAdmin,
  RESERVATIONS_PATH,
  ReservationsLayout,
} from "./ReservationsLayout";

const SORTS: Record<DemandSort, string> = {
  reservas: "Más reservas",
  unidades: "Más unidades",
  antiguedad: "Más antiguas",
};

/** F-062 CA-1, CA-2: what customers wait for, by variant, to decide what to restock first. */
export async function ReservationsView(props: AdminViewServerProps) {
  requireAdmin(props, RESERVATIONS_PATH);
  const sort = demandSort(props.searchParams?.orden);
  const rows = await reservationDemand(
    props.initPageResult.req.payload,
    sort,
    (await getSettings()).reservationWarningDays,
  );
  return (
    <ReservationsLayout view={props} title="Reservas">
      {rows.length === 0 ? (
        <p>No hay reservas ni avisos pendientes.</p>
      ) : (
        <>
          <nav aria-label="Ordenar las reservas">
            <ul className="reservations__sorts">
              {(Object.keys(SORTS) as DemandSort[]).map((key) => (
                <li key={key}>
                  <Link
                    href={`${RESERVATIONS_PATH}?orden=${key}`}
                    className={`btn btn--size-small btn--style-${key === sort ? "primary" : "secondary"}`}
                    aria-current={key === sort ? "true" : undefined}
                  >
                    {SORTS[key]}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <ul className="reservations__list" aria-label="Variantes que esperan stock">
            {rows.map((row) => {
              const name = row.variant ? `${row.product}, ${row.variant}` : row.product;
              return (
                <li key={row.variantId} data-variant={row.variantId}>
                  <h2>
                    <Link href={`${RESERVATIONS_PATH}/${row.variantId}`}>{name}</Link>{" "}
                    <DueBadge due={row.due} />
                  </h2>
                  <dl>
                    <Fact label="Reservas">{row.reservations}</Fact>
                    <Fact label="Unidades">{row.units}</Fact>
                    <Fact label="Más antigua">{row.oldest ? formatDate(row.oldest) : "—"}</Fact>
                    <Fact label="Fecha máxima más próxima">
                      {row.until ? formatDay(row.until) : "—"}
                    </Fact>
                    <Fact label="Suscritos a «Avísame»">{row.notices}</Fact>
                  </dl>
                  <Link
                    href={lotLink(row.variantId)}
                    className="btn btn--style-secondary btn--size-small"
                    aria-label={`Dar de alta un lote de ${name}`}
                  >
                    Dar de alta un lote
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </ReservationsLayout>
  );
}
