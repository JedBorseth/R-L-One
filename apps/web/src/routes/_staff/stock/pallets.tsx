import { MAX_LOAD_TAGS, MAX_PALLET_MOVES, poRefText, type StockPallet } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ForkliftIcon, PrinterIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { customerColumn } from "@/components/account-column";
import { CustomerFilter } from "@/components/account-filter";
import { type Column, DataTable } from "@/components/data-table";
import { csvColumnsOf } from "@/components/data-table/export-context";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { column, figures } from "@/components/setup/setup-parts";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { FinishedStockTabs } from "@/components/stock/finished-stock-tabs";
import { LoadTagLink } from "@/components/stock/load-tag-link";
import type { MovePalletTarget } from "@/components/stock/move-pallet-dialog";
import { palletMoveColumn, palletNumber } from "@/components/stock/pallet-columns";
import { PartFilter } from "@/components/stock/part-filter";
import { SplitPalletDialog, type SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { only, palletNo, partColumn, wide } from "@/components/tooling/columns";
import {
  hasLoadTag,
  jobOrFree,
  loadTagColumn,
  referenceColumn,
  splitColumn,
} from "@/components/tooling/pallet-columns";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { dateTime, formatInteger, label, money, price, qty, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";

const MovePalletDialog = openedLater(() =>
  import("@/components/stock/move-pallet-dialog").then((m) => m.MovePalletDialog),
);

const stockViews = ["finished", "material", "all"] as const;
type StockView = (typeof stockViews)[number];

const palletsSearch = searchParams({
  /** Found whatever stock it is, used up or not. */
  pallet: number,
  part: number,
  customer: string,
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
 * Finished stock (Trello card 116), on the Pallets screen's old path so that bookmarks still open
 * it.
 */
export const Route = createFileRoute("/_staff/stock/pallets")({
  validateSearch: palletsSearch,
  component: FinishedStockPage,
});

const palletValue = (p: StockPallet) => (p.unitCost === null ? null : p.quantity * p.unitCost);

const columns: ReadonlyArray<Column<StockPallet>> = [
  column("Pallet", (p) => p.id, palletNo),
  partColumn,
  wide("Description", (p) => p.partDescription),
  customerColumn,
  column("Kind", (p) => label(p.partKind), text, { priority: 3 }),
  column("Location", (p) => p.locationCode),
  column("Warehouse", (p) => p.warehouseCode, text, { priority: 3 }),
  column("Type", (p) => p.palletTypeCode, text, { priority: 2 }),
  referenceColumn(2),
  {
    header: "PO",
    // Board is a lot of sheets from one PO; finished pallets carry none, so their list leaves it
    // out.
    cell: (p) => (p.partKind === "board" ? poRefText(p.poRef) : "—"),
    sort: (p) => (p.partKind === "board" ? p.poRef : null),
  },
  figures("Quantity", (p) => p.quantity),
  column("Unit cost", (p) => p.unitCost, price, { numeric: true, priority: 3 }),
  column("Value", palletValue, money, {
    numeric: true,
    csv: (p) => cents(palletValue(p)),
    priority: 1,
  }),
  column("Job", (p) => p.worksOrderNo, jobOrFree),
  column("Created", (p) => p.createdAt, dateTime, { priority: 2 }),
];

const closedColumn = column("Closed", (p: StockPallet) => p.closedAt, dateTime, { priority: 1 });

const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost" && c.header !== "Value");

const positiveInt = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

const canSplit = (p: StockPallet) =>
  p.partKind === "finished" && p.quantity > 1 && p.closedAt === null;

/** One cell a pallet, so nothing is off the side of a phone. The file has `all` columns. */
const phoneColumns = (
  all: ReadonlyArray<Column<StockPallet>>,
  buttons: ReadonlyArray<Column<StockPallet>>,
): ReadonlyArray<Column<StockPallet>> => [
  {
    header: "Pallet",
    csv: csvColumnsOf(all),
    className: "whitespace-normal",
    cell: (p) => (
      <span className="block min-w-0 space-y-0.5">
        <span className="block">
          <span className="font-mono font-semibold">{p.id}</span>{" "}
          <PartLink partId={p.partId}>{p.partNo}</PartLink>
        </span>
        <span className="block">
          <span className="font-semibold tabular">{qty(p.quantity)}</span> in {text(p.locationCode)}
        </span>
        <span className="text-muted-foreground line-clamp-2 block text-xs">
          {p.partDescription}
        </span>
        <span className="block text-xs">
          {jobOrFree(p.worksOrderNo)}
          {p.closedAt && <> · closed {dateTime(p.closedAt)}</>}
        </span>
      </span>
    ),
  },
  {
    header: "",
    keep: true,
    className: "w-px",
    cell: (p) => (
      <span className="flex flex-col items-start gap-1">
        {buttons.map((c, i) => (
          // The buttons are always the same, in the same order.
          <Fragment key={i}>{c.cell(p)}</Fragment>
        ))}
      </span>
    ),
  },
];

/**
 * A pallet's number, a part or Board to issue shows whatever stock it names, so links from other
 * pages find it.
 */
const stockView = (search: ReturnType<typeof palletsSearch>): StockView =>
  search.stock ??
  (search.pallet !== undefined || search.part !== undefined || search.boardToIssue
    ? "all"
    : "finished");

function FinishedStockPage() {
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const phone = useIsMobile();
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const { picked, pick, clear } = usePicked();
  const [moving, setMoving] = useState<ReadonlyArray<MovePalletTarget> | null>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const stock = stockView(search);
  const list = pagedQuery(
    "pagePallets",
    {
      ...(search.pallet ? { palletId: search.pallet, includeClosed: true } : {}),
      ...(search.part ? { partId: search.part } : {}),
      ...(search.job ? { worksOrderNo: search.job } : {}),
      ...(search.customer ? { customerCode: search.customer } : {}),
      ...(search.location ? { locationCode: search.location } : {}),
      ...(stock === "all" ? {} : { stockClass: stock }),
      ...(search.free ? { freeOnly: true } : {}),
      ...(search.boardToIssue ? { boardToIssue: true } : {}),
      ...(search.closed ? { includeClosed: true } : {}),
    },
    { rowKey: (p) => p.id },
  );

  return (
    <Page
      tabs={<FinishedStockTabs current="pallets" />}
      title="Finished stock"
      description="Finished boxes on hand, with pallet quantities and the job they're for. For board (lots by PO), rolls and bought-in parts, choose Board and material under Stock."
      actions={
        <>
          <Button variant="outline" asChild>
            <Link to="/stock/load-tags">
              <PrinterIcon />
              Load tag by hand
            </Link>
          </Button>
          <AdjustStockAction />
        </>
      }
    >
      <Section title="Pallets">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Pallet"
              placeholder="Pallet number"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.pallet ? String(search.pallet) : ""}
              onChange={(pallet) => setSearch({ pallet: palletNumber(pallet) ?? undefined })}
            />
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
            <CustomerFilter
              value={search.customer}
              onChange={(customer) => setSearch({ customer })}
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
            {(pallets) => {
              // Only pallets the list shows: a tick the filters hide does nothing.
              const tagged = pallets.filter(hasLoadTag);
              const ticked = tagged.filter((p) => picked.has(p.id));
              const facts = [
                ...(showCosts ? columns : columnsWithoutCosts).filter(
                  (c) => stock !== "finished" || c.header !== "PO",
                ),
                ...only(search.closed ?? false, closedColumn),
              ];
              const buttons = [
                loadTagColumn,
                ...only(
                  canCall("movePallet"),
                  palletMoveColumn((p) => setMoving([p])),
                ),
                ...only(canCall("splitPallet"), splitColumn(setSplitting, canSplit)),
              ];
              return (
                <>
                  {ticked.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="tabular">{formatInteger(ticked.length)} ticked</span>
                      <LoadTagLink
                        palletIds={ticked.slice(0, MAX_LOAD_TAGS).map((p) => p.id)}
                        size="sm"
                      >
                        Print {formatInteger(Math.min(ticked.length, MAX_LOAD_TAGS))} load{" "}
                        {ticked.length === 1 ? "tag" : "tags"}
                      </LoadTagLink>
                      {canCall("movePallets") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setMoving(ticked.slice(0, MAX_PALLET_MOVES))}
                        >
                          <ForkliftIcon />
                          Move {formatInteger(Math.min(ticked.length, MAX_PALLET_MOVES))}{" "}
                          {ticked.length === 1 ? "pallet" : "pallets"}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={clear}>
                        Clear ticks
                      </Button>
                      {ticked.length > MAX_LOAD_TAGS && (
                        <span className="text-muted-foreground">
                          {MAX_LOAD_TAGS} print or move at a time.
                        </span>
                      )}
                    </div>
                  )}
                  <DataTable
                    rows={pallets}
                    exportAs="pallets"
                    columns={[
                      {
                        header: (
                          <PickAllBox
                            nos={tagged.map((p) => p.id)}
                            label="Tick every pallet shown"
                            picked={picked}
                            pick={pick}
                          />
                        ),
                        cell: (p) =>
                          hasLoadTag(p) && (
                            <PickBox
                              no={p.id}
                              label={`Tick pallet ${p.id}`}
                              picked={picked}
                              pick={pick}
                            />
                          ),
                        className: "w-9 pr-0",
                      },
                      ...(phone ? phoneColumns(facts, buttons) : [...facts, ...buttons]),
                    ]}
                    rowKey={(p) => p.id}
                    empty="No pallets match."
                  />
                </>
              );
            }}
          </PagedView>
          <MovePalletDialog
            open={moving !== null}
            onOpenChange={(open) => !open && setMoving(null)}
            pallets={moving ?? []}
            onMoved={clear}
          />
          <SplitPalletDialog
            pallet={splitting}
            onOpenChange={(open) => !open && setSplitting(null)}
          />
        </div>
      </Section>
    </Page>
  );
}
