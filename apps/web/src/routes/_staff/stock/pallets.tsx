import { type Code, poRefText, type StockPallet } from "@rl-one/domain";
import { stockClasses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ScissorsIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { JobLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartFilter } from "@/components/stock/part-filter";
import { SplitPalletDialog, type SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, label, money, price, qty, text } from "@/lib/format";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const palletsSearch = searchParams({
  part: number,
  location: string,
  /** Finished stock or material. */
  stock: literal(stockClasses),
  job: number,
  free: boolean,
  /** Board held for an outstanding job that has had none issued (the dashboard's queue). */
  boardToIssue: boolean,
  closed: boolean,
});

export const Route = createFileRoute("/_staff/stock/pallets")({
  validateSearch: palletsSearch,
  component: PalletsPage,
});

const columns: ReadonlyArray<Column<StockPallet>> = [
  { header: "Pallet", cell: (p) => <span className="font-mono">{p.id}</span> },
  { header: "Part", cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink> },
  {
    header: "Description",
    cell: (p) => (
      <span className="block max-w-xs truncate" title={p.partDescription}>
        {text(p.partDescription)}
      </span>
    ),
  },
  { header: "Kind", cell: (p) => label(p.partKind) },
  {
    header: "Location",
    cell: (p) => text(p.warehouseCode ? `${p.locationCode} · ${p.warehouseCode}` : p.locationCode),
  },
  { header: "Type", cell: (p) => text(p.palletTypeCode) },
  { header: "Reference", cell: (p) => text(p.reference) },
  {
    header: "PO",
    priority: 2,
    // Board is a lot of sheets from one PO; finished pallets carry none.
    cell: (p) => (p.partKind === "board" ? poRefText(p.poRef) : "—"),
  },
  { header: "Quantity", cell: (p) => qty(p.quantity), numeric: true },
  { header: "Unit cost", cell: (p) => price(p.unitCost), numeric: true },
  {
    header: "Value",
    cell: (p) => money(p.unitCost === null ? null : p.quantity * p.unitCost),
    numeric: true,
  },
  { header: "Job", cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free") },
  { header: "Created", cell: (p) => dateTime(p.createdAt) },
  { header: "Closed", cell: (p) => dateTime(p.closedAt) },
];

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost" && c.header !== "Value");

const positiveInt = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Split, on an open finished pallet's row. */
const splitColumn = (onSplit: (pallet: SplitPalletTarget) => void): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) =>
    p.partKind === "finished" && p.quantity > 1 && p.closedAt === null ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Split pallet ${p.id}`}
        onClick={() =>
          onSplit({ id: p.id, partNo: p.partNo, quantity: p.quantity, jobNo: p.jobNo })
        }
      >
        <ScissorsIcon />
        Split
      </Button>
    ) : null,
});

function PalletsPage() {
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listPallets", {
    ...(search.part ? { partId: search.part } : {}),
    ...(search.job ? { worksOrderNo: search.job } : {}),
    ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
    ...(search.stock ? { stockClass: search.stock } : {}),
    ...(search.free ? { freeOnly: true } : {}),
    ...(search.boardToIssue ? { boardToIssue: true } : {}),
    ...(search.closed ? { includeClosed: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Pallets"
      description="Every pallet by part, job and location. Board is kept by the sheet: its rows are lots of one PO."
      actions={
        <>
          <Link
            to="/stock/locations"
            className="text-primary text-sm underline-offset-4 hover:underline"
          >
            Inventory by location
          </Link>
          <AdjustStockAction />
        </>
      }
    >
      <Section title="Pallets">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Location"
              placeholder="Location code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.location ?? ""}
              onChange={(location) => setSearch({ location: location || undefined })}
            />
            <SearchFilter
              label="Job"
              placeholder="Job number"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.job ? String(search.job) : ""}
              onChange={(job) => setSearch({ job: positiveInt(job) })}
            />
            <PartFilter value={search.part} onChange={(part) => setSearch({ part })} />
            <SelectFilter
              label="Stock"
              value={search.stock}
              options={stockClasses}
              onChange={(stock) => setSearch({ stock })}
            />
            <CheckboxFilter
              label="Free only"
              checked={search.free ?? false}
              onChange={(free) => setSearch({ free: free || undefined })}
            />
            <CheckboxFilter
              label="Board to issue"
              checked={search.boardToIssue ?? false}
              onChange={(boardToIssue) => setSearch({ boardToIssue: boardToIssue || undefined })}
            />
            <CheckboxFilter
              label="Include closed"
              checked={search.closed ?? false}
              onChange={(closed) => setSearch({ closed: closed || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(pallets) => (
              <DataTable
                rows={pallets}
                columns={[
                  ...(showCosts ? columns : columnsWithoutCosts),
                  ...(canCall("splitPallet") ? [splitColumn(setSplitting)] : []),
                ]}
                rowKey={(p) => p.id}
                limit={LIMIT}
                empty="No pallets match."
              />
            )}
          </QueryView>
          <SplitPalletDialog
            pallet={splitting}
            onOpenChange={(open) => !open && setSplitting(null)}
          />
        </div>
      </Section>
    </Page>
  );
}
