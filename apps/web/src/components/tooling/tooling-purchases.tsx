import type { Tooling } from "@rl-one/domain";
import { RecordFiles } from "@/components/app/record-files";
import { PurchaseOrderLink } from "@/components/links";
import { Difference } from "@/components/purchasing/tooling-po";
import { useAccess } from "@/lib/access";
import { date, formatMoney } from "@/lib/format";

/**
 * Where a die or plate set came from (Trello card 69): the tooling PO lines that bought it, what
 * it cost next to what customers were charged for it, and the files that went to the maker with
 * each PO (CADs, artwork), which stay on the PO.
 */
export function ToolingPurchases({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  if (tool.purchases.length === 0) return null;
  const poNos = [...new Set(tool.purchases.map((p) => p.poNo))];
  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Purchases">
      <h3 className="text-sm font-medium">Bought on</h3>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="py-1 text-left font-medium">PO</th>
            <th className="py-1 text-left font-medium">Supplier</th>
            <th className="py-1 text-left font-medium">Ordered</th>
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
              <td className="py-1">{date(p.orderDate)}</td>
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
      {seesPos &&
        poNos.map((poNo) => (
          <div key={poNo} className="grid gap-1">
            <span className="text-muted-foreground text-xs">Files sent with PO {poNo}</span>
            <RecordFiles kind="purchaseOrder" recordKey={String(poNo)} />
          </div>
        ))}
    </section>
  );
}
