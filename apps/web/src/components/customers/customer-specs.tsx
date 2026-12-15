import type { CustomerCode, SpecSummary } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SpecLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { NewSpecButton } from "@/components/specs/new-spec-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { money, size, text } from "@/lib/format";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

const specColumns: ReadonlyArray<Column<SpecSummary>> = [
  { header: "Spec", cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} /> },
  { header: "Customer ref", cell: (s) => text(s.customerRef) },
  { header: "Description", cell: (s) => text(s.description) },
  { header: "Style", cell: (s) => text(s.styleNo) },
  { header: "Size (L × W × D)", cell: (s) => size(s.length16ths, s.width16ths, s.depth16ths) },
  { header: "Grade", cell: (s) => text(s.grade) },
  { header: "Status", cell: (s) => <StatusBadge kind="spec" status={s.status} /> },
  { header: "Potential / yr", cell: (s) => money(s.potentialValue), numeric: true },
];

/** The customer's specifications (Specifications By Customer, PCKe006). */
export function CustomerSpecs({ code }: { readonly code: CustomerCode }) {
  const atom = RlOneClient.query(
    "listSpecs",
    { customerCode: code, limit: 200 },
    { reactivityKeys: [specsKey] },
  );
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const showPrices = useAccess().can("prices.view");
  return (
    <Panel
      title="Specifications"
      description="Every spec on file for this account"
      action={<NewSpecButton customerCode={code} />}
    >
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={
              showPrices ? specColumns : specColumns.filter((c) => c.header !== "Potential / yr")
            }
            rowKey={(s) => s.specNo}
            limit={200}
            empty="No specifications."
          />
        )}
      </QueryView>
    </Panel>
  );
}
