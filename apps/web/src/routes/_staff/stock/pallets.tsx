import { type Code, poRefText, type StockPallet } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ScissorsIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { JobLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartFilter } from "@/components/stock/part-filter";
import { SplitPalletDialog, type SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, label, money, price, qty, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";

/** Which stock the list shows: finished boxes, material (board, rolls, bought-in parts), or all. */
const stockViews = ["finished", "material", "all"] as const;
type StockView = (typeof stockViews)[number];

const palletsSearch = searchParams({
  part: number,
  location: string,
  /** Left out: finished boxes, unless a part or Board to issue says which stock is meant. */
  stock: literal(stockViews),
  job: number,
  free: boolean,
  /** Board held for an outstanding job that has had none issued (the dashboard's queue). */
  boardToIssue: boolean,
  closed: boolean,
});

/**
 * Finished stock (Trello card 116). The route keeps its old path, so pins and bookmarks to the
 * Pallets screen still open it; it lists finished boxes unless the filter asks for material.
 */
export const Route = createFileRoute("/_staff/stock/pallets")({
  validateSearch: palletsSearch,
  component: FinishedStockPage,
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

/**
 * The stock the list shows. Left out of the address it is finished boxes, but a part filter
 * (a part is one kind of stock) or Board to issue (the dashboard's queue) shows whatever they
 * name, so links from a roll's page or the dashboard still find their pallets.
 */
const stockView = (search: {
  readonly stock?: StockView | undefined;
  readonly part?: number | undefined;
  readonly boardToIssue?: boolean | undefined;
}): StockView =>
  search.stock ?? (search.part !== undefined || search.boardToIssue ? "all" : "finished");

function FinishedStockPage() {
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const stock = stockView(search);
  const list = pagedQuery(
    "pagePallets",
    {
      ...(search.part ? { partId: search.part } : {}),
      ...(search.job ? { worksOrderNo: search.job } : {}),
      ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
      ...(stock === "all" ? {} : { stockClass: stock }),
      ...(search.free ? { freeOnly: true } : {}),
      ...(search.boardToIssue ? { boardToIssue: true } : {}),
      ...(search.closed ? { includeClosed: true } : {}),
    },
    { rowKey: (p) => p.id },
  );

  return (
    <Page
      title="Finished stock"
      description="Finished boxes on hand, with pallet quantities and the job they're for. For board (lots by PO), rolls and bought-in parts, choose Board and material under Stock."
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
              value={stock === "all" ? undefined : stock}
              options={[
                ["finished", "Finished boxes"],
                ["material", "Board and material"],
              ]}
              allLabel="All stock"
              onChange={(next) => setSearch({ stock: next ?? "all" })}
            />
            <CheckboxFilter
              label="Free only"
              checked={search.free ?? false}
              onChange={(free) => setSearch({ free: free || undefined })}
            />
            <CheckboxFilter
              label="Board to issue"
              checked={search.boardToIssue ?? false}
              onChange={(boardToIssue) =>
                // Board to issue is board: the Stock filter goes back to showing what it names.
                setSearch({ boardToIssue: boardToIssue || undefined, stock: undefined })
              }
            />
            <CheckboxFilter
              label="Include closed"
              checked={search.closed ?? false}
              onChange={(closed) => setSearch({ closed: closed || undefined })}
            />
          </FilterBar>
          <PagedView query={list} noun="pallets">
            {(pallets) => (
              <DataTable
                rows={pallets}
                columns={[
                  ...(showCosts ? columns : columnsWithoutCosts),
                  ...(canCall("splitPallet") ? [splitColumn(setSplitting)] : []),
                ]}
                rowKey={(p) => p.id}
                empty="No pallets match."
              />
            )}
          </PagedView>
          <SplitPalletDialog
            pallet={splitting}
            onOpenChange={(open) => !open && setSplitting(null)}
          />
        </div>
      </Section>
    </Page>
  );
}
