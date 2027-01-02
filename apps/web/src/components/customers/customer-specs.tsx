import type { CustomerCode, SpecSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { NewSpecButton } from "@/components/specs/new-spec-dialog";
import { MAX_PRINT_ITEMS } from "@/components/specs/print-items";
import { useCanPrintItemPrices } from "@/components/specs/print-prices";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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

/**
 * Whether an item can have approved prices to print. Its row is its latest version's: one still to
 * be approved after an earlier one sells at the earlier one's prices.
 */
const mayHavePrices = (s: SpecSummary) =>
  !s.aiUnreviewed && (s.versionNo > 1 || s.status === "approved" || s.status === "live");

/**
 * The customer's specifications (Specifications By Customer, PCKe006). Staff who may print prices
 * can tick items and print them as one PDF.
 */
export function CustomerSpecs({ code }: { readonly code: CustomerCode }) {
  const items = pagedQuery("pageSpecs", { customerCode: code }, specCataloguePaging);
  // The potential value a year is a selling value: blank from the server without `prices.view`.
  const showPrices = useAccess().can("prices.view");
  const canPrint = useCanPrintItemPrices();
  const [picked, setPicked] = useState<ReadonlyArray<string>>([]);
  const pick: Column<SpecSummary> = {
    header: <span className="sr-only">Pick to print prices</span>,
    className: "w-8 pr-0",
    keep: true,
    sort: null,
    cell: (s) =>
      mayHavePrices(s) ? (
        <Checkbox
          aria-label={`Pick item ${s.specNo} to print its prices`}
          className="translate-y-0.5"
          checked={picked.includes(s.specNo)}
          disabled={!picked.includes(s.specNo) && picked.length >= MAX_PRINT_ITEMS}
          onCheckedChange={(on) =>
            setPicked((now) =>
              on === true ? [...now, s.specNo] : now.filter((itemNo) => itemNo !== s.specNo),
            )
          }
        />
      ) : null,
  };
  const columns = showPrices
    ? specColumns
    : specColumns.filter((c) => c.header !== "Potential / yr");
  return (
    <Panel
      title="Items"
      description={`Every item on file for this account${canPrint ? ". Tick items to print their approved prices as one PDF." : ""}`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <NewSpecButton customerCode={code} />
          {picked.length > 0 && (
            <Button size="sm" asChild>
              <Link to="/specs/print" search={{ items: picked.join(",") }}>
                <PrinterIcon />
                Print prices of {picked.length === 1 ? "1 item" : `${picked.length} items`}
              </Link>
            </Button>
          )}
        </div>
      }
    >
      <PagedView query={items} noun="items">
        {(rows) => (
          <DataTable
            rows={rows}
            columns={canPrint ? [pick, ...columns] : columns}
            rowKey={(s) => s.specNo}
            empty="No items."
          />
        )}
      </PagedView>
    </Panel>
  );
}
