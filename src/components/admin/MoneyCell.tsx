const CHF = new Intl.NumberFormat("es-CH", { style: "currency", currency: "CHF" });

/** F-040 CA-1: amounts are stored in Rappen; the list shows them as money. */
export function MoneyCell({ cellData }: { cellData?: unknown }) {
  return <span>{typeof cellData === "number" ? CHF.format(cellData / 100) : "—"}</span>;
}
