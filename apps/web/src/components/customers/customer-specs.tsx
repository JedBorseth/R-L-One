import type { CustomerCode, SpecSummary } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { NewSpecButton } from "@/components/specs/new-spec-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { money, size, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { specCataloguePaging } from "@/rpc/specs";

const specColumns: ReadonlyArray<Column<SpecSummary>> = [
  { header: "Item", cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} /> },
  { header: "Customer ref", priority: 2, cell: (s) => text(s.customerRef) },
  {
    header: "Description",
    className: fillColumn,
    cell: (s) => <OneLine fill>{s.description}</OneLine>,
  },
  { header: "Style", priority: 2, cell: (s) => text(s.styleNo) },
  { header: "Size (L × W × D)", cell: (s) => size(s.length16ths, s.width16ths, s.depth16ths) },
  { header: "Grade", priority: 2, cell: (s) => text(s.grade) },
  { header: "Status", cell: (s) => <StatusBadge kind="spec" status={s.status} /> },
  { header: "Potential / yr", priority: 3, cell: (s) => money(s.potentialValue), numeric: true },
];

/** The customer's specifications (Specifications By Customer, PCKe006). */
export function CustomerSpecs({ code }: { readonly code: CustomerCode }) {
  const items = pagedQuery("pageSpecs", { customerCode: code }, specCataloguePaging);
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const showPrices = useAccess().can("prices.view");
  return (
    <Panel
      title="Items"
      description="Every item on file for this account"
      action={<NewSpecButton customerCode={code} />}
    >
      <PagedView query={items} noun="items">
        {(rows) => (
          <DataTable
            rows={rows}
            columns={
              showPrices ? specColumns : specColumns.filter((c) => c.header !== "Potential / yr")
            }
            rowKey={(s) => s.specNo}
            empty="No items."
          />
        )}
      </PagedView>
    </Panel>
  );
}
