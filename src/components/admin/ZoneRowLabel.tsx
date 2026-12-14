"use client";

import { useRowLabel } from "@payloadcms/ui";

interface ZoneRow {
  name?: string | null;
  countries?: string[] | null;
}

/** A zone's row title in «Envíos» (F-031 CA-1): its name and how many countries it has. */
export const ZoneRowLabel = () => {
  const { data, rowNumber } = useRowLabel<ZoneRow>();
  const name = data?.name?.trim() || `Zona ${(rowNumber ?? 0) + 1}`;
  const count = Array.isArray(data?.countries) ? data.countries.length : 0;
  return (
    <span>
      {name} · {count === 1 ? "1 país" : `${count} países`}
    </span>
  );
};
