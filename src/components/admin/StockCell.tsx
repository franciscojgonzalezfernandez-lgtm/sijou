import { stockTone } from "@/domain/stock/move";
import { getSettings } from "@/lib/settings";

import { AdminIcon } from "./icons";

const LOOK = {
  out: { tone: "bad", icon: "alert", text: "Agotado" },
  low: { tone: "warn", icon: "clock", text: "Stock bajo" },
  ok: { tone: "ok", icon: "box", text: "En stock" },
} as const;

/**
 * F-019 CA-10: the Stock column of the variants list as a coloured badge. A server component: the
 * low-stock threshold comes from Configuración (cached), with no request per row.
 */
export async function StockCell({ cellData }: { cellData?: unknown }) {
  if (typeof cellData !== "number") return <span>—</span>;
  const { lowStockThreshold } = await getSettings();
  const look = LOOK[stockTone(cellData, lowStockThreshold)];
  return (
    <span className={`stock-chip stock-chip--${look.tone}`}>
      <AdminIcon name={look.icon} />
      {cellData}
      <span className="stock-chip__text">{look.text}</span>
    </span>
  );
}
