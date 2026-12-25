import { Link } from "@payloadcms/ui";
import { notFound } from "next/navigation";
import type { AdminViewServerProps } from "payload";

import { reservationQueue } from "@/lib/reservation-panel";
import { getSettings } from "@/lib/settings";

import { NewDateForm } from "./NewDateForm";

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

/** F-062 CA-3: one variant's queue, in the order a new lot serves it. */
export async function ReservationQueueView(props: AdminViewServerProps) {
  const id = String(props.params?.segments?.[1] ?? "");
  requireAdmin(props, `${RESERVATIONS_PATH}/${id}`);
  const found = /^\d+$/.test(id)
    ? await reservationQueue(
        props.initPageResult.req.payload,
        Number(id),
        (await getSettings()).reservationWarningDays,
      )
    : null;
  if (!found) notFound();
  const { queue, notices } = found;
  const overdue = queue.filter((entry) => entry.due === "overdue").length;
  const name = found.variant ? `${found.product}, ${found.variant}` : found.product;
  return (
    <ReservationsLayout
      view={props}
      title={name}
      parent={{ label: "Reservas", url: RESERVATIONS_PATH }}
    >
      <p>{notices === 1 ? "1 persona suscrita" : `${notices} personas suscritas`} a «Avísame».</p>
      <p>
        <Link href={lotLink(found.variantId)} className="btn btn--style-primary btn--size-small">
          Dar de alta un lote
        </Link>
      </p>
      {overdue > 0 && <NewDateForm variantId={found.variantId} count={overdue} />}
      {queue.length === 0 ? (
        <p>No hay reservas esperando esta variante.</p>
      ) : (
        <>
          <p>
            Al entrar stock se sirven en este orden. Una reserva que no cabe entera espera y pasa la
            siguiente que quepa.
          </p>
          <ol className="reservations__list" aria-label="Cola de reservas">
            {queue.map((entry, index) => (
              <li key={entry.lineId} data-order={entry.number}>
                <h2>
                  {index + 1}.{" "}
                  <Link href={`/admin/collections/orders/${entry.orderId}`}>
                    Pedido {entry.number}
                  </Link>{" "}
                  <DueBadge due={entry.due} />
                </h2>
                <dl>
                  <Fact label="Cliente">
                    {entry.customer}
                    <br />
                    {entry.email}
                  </Fact>
                  <Fact label="Unidades">{entry.units}</Fact>
                  <Fact label="Fecha de la reserva">{formatDate(entry.at)}</Fact>
                  <Fact label="Fecha máxima">{entry.until ? formatDay(entry.until) : "—"}</Fact>
                  {entry.due === "overdue" && (
                    <Fact label="El cliente">
                      {entry.choice === "wait" ? "Prefiere esperar" : "No ha respondido"}
                    </Fact>
                  )}
                </dl>
              </li>
            ))}
          </ol>
        </>
      )}
    </ReservationsLayout>
  );
}
