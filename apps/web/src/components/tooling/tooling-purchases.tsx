import type { Tooling, ToolingPurchase } from "@rl-one/domain";
import { condensedTable } from "@/components/data-table/condensed";
import { PurchaseOrderLink } from "@/components/links";
import { Difference } from "@/components/purchasing/tooling-po";
import { useAccess } from "@/lib/access";
import { date, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** What the receiver found: "Matched the CAD", "Did not match: …", or nothing yet. */
const checkText = (tool: Tooling, p: ToolingPurchase) => {
  const drawing = tool.kind === "die" ? "CAD" : "artwork";
  if (p.matches === null) return "—";
  return p.matches
    ? `Matched the ${drawing}`
    : `Did not match the ${drawing}${p.checkNote ? `: ${p.checkNote}` : ""}`;
};

/**
 * Where a die or plate set came from (Trello card 69): the tooling PO lines that bought or
 * repaired it, what each found when it arrived (Trello card 114), and what it cost next to what
 * customers were charged for it. The files that went to the maker with each PO were put on the
 * tool when it arrived, so they are in its own Files panel.
 */
export function ToolingPurchases({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (tool.purchases.length === 0) return null;
  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Purchases">
      <h3 className="text-sm font-medium">Bought on</h3>
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="py-1 text-left font-medium">PO</th>
            <th className="py-1 text-left font-medium">Supplier</th>
            <th className="py-1 text-left font-medium">Ordered</th>
            <th className="py-1 text-left font-medium">When it arrived</th>
            {tool.cost !== null && <th className="py-1 text-right font-medium">Cost</th>}
            {tool.cost !== null && <th className="py-1 text-right font-medium">Charged</th>}
          </tr>
        </thead>
        <tbody>
          {tool.purchases.map((p) => (
            <tr
              key={`${p.poNo}-${p.lineNo}`}
              className={p.status === "cancelled" ? "opacity-60" : ""}
            >
              <td className="py-1">
                {seesPos ? <PurchaseOrderLink poNo={p.poNo} /> : p.poNo}
                <span className="text-muted-foreground">/{p.lineNo}</span>
                {p.status === "cancelled" && (
                  <span className="text-muted-foreground"> (cancelled)</span>
                )}
              </td>
              <td className="py-1">{p.supplierName}</td>
              <td className="py-1">
                {date(p.orderDate)}
                {p.repair && <span className="text-muted-foreground"> (repair)</span>}
              </td>
              <td
                className={
                  p.matches === false ? "text-critical-ink py-1" : "text-muted-foreground py-1"
                }
              >
                {checkText(tool, p)}
              </td>
              {tool.cost !== null && (
                <td className="py-1 text-right tabular">
                  {p.cost === null ? "—" : formatMoney(p.cost)}
                </td>
              )}
              {tool.cost !== null && (
                <td className="py-1 text-right tabular">
                  {p.charge === null ? "—" : formatMoney(p.charge)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {tool.cost !== null && (
        <p className="text-sm" data-testid="tooling-cost-vs-charge">
          Cost {formatMoney(tool.cost)} · charged {formatMoney(tool.charge ?? 0)} ·{" "}
          <Difference cost={tool.cost} charge={tool.charge} />
        </p>
      )}
    </section>
  );
}
