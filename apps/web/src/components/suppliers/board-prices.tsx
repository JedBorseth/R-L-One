import type { SupplierMaterial } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const priceColumns: ReadonlyArray<Column<SupplierMaterial>> = [
  { header: "Grade", cell: (m) => m.grade },
  { header: "Supplier ref", cell: (m) => text(m.supplierRef) },
  { header: "Currency", cell: (m) => m.currencyCode },
  { header: "Transport", cell: (m) => money(m.transportCost), numeric: true },
  {
    header: "Price per MSF by ft² band",
    cell: (m) =>
      m.bands.length === 0
        ? "—"
        : m.bands
            .map((b) => `${qty(b.fromFt2)}–${qty(b.toFt2)}: ${money(b.pricePerMsf)}`)
            .join(" · "),
    className: "max-w-lg whitespace-normal text-xs",
  },
  { header: "", cell: (m) => (m.active ? null : <StatusBadge status="inactive" />) },
];

/** Board grades this supplier sells, with their area price bands (read-only). */
export function BoardPrices({ code }: { readonly code: string }) {
  const atom = RlOneClient.query("listSupplierMaterials", {
    supplierCode: code,
    includeInactive: true,
  });
  return (
    <Panel title="Board prices" description="Grades this supplier sells, with area price bands">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={priceColumns}
            rowKey={(m) => m.id}
            empty="No board grades from this supplier."
          />
        )}
      </QueryView>
    </Panel>
  );
}
