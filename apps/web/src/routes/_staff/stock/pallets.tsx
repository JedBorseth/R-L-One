import { MAX_LOAD_TAGS, MAX_PALLET_MOVES, poRefText, type StockPallet } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ForkliftIcon, PrinterIcon, ScissorsIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { customerColumn } from "@/components/account-column";
import { CustomerFilter } from "@/components/account-filter";
import { type Column, DataTable } from "@/components/data-table";
import { csvColumnsOf } from "@/components/data-table/export-context";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { JobLink, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { FinishedStockTabs } from "@/components/stock/finished-stock-tabs";
import { LoadTagLink } from "@/components/stock/load-tag-link";
import type { MovePalletTarget } from "@/components/stock/move-pallet-dialog";
import { palletMoveColumn, palletNumber } from "@/components/stock/pallet-columns";
import { PartFilter } from "@/components/stock/part-filter";
import { SplitPalletDialog, type SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import {
  dateTime,
  formatInteger,
  label,
  money,
  price,
  qty,
  stockReference,
  text,
} from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";

const MovePalletDialog = openedLater(() =>
  import("@/components/stock/move-pallet-dialog").then((m) => m.MovePalletDialog),
);

/** Which stock the list shows: finished boxes, material (board, rolls, bought-in parts), or all. */
const stockViews = ["finished", "material", "all"] as const;
type StockView = (typeof stockViews)[number];

const palletsSearch = searchParams({
  /** One pallet, by the number on its load tag: found whatever stock it is, used up or not. */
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
 * Finished stock (Trello card 116). The route keeps its old path, so pins and bookmarks to the
 * Pallets screen still open it; it lists finished boxes unless the filter asks for material.
 */
export const Route = createFileRoute("/_staff/stock/pallets")({
  validateSearch: palletsSearch,
  component: FinishedStockPage,
});

const palletValue = (p: StockPallet) => (p.unitCost === null ? null : p.quantity * p.unitCost);

const columns: ReadonlyArray<Column<StockPallet>> = [
  { header: "Pallet", cell: (p) => <span className="font-mono">{p.id}</span>, sort: (p) => p.id },
  {
    header: "Part",
    cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink>,
    sort: (p) => p.partNo,
  },
  {
    header: "Description",
    cell: (p) => <OneLine fill>{p.partDescription}</OneLine>,
    sort: (p) => p.partDescription,
    className: "w-full",
  },
  customerColumn,
  {
    header: "Kind",
    cell: (p) => label(p.partKind),
    sort: (p) => label(p.partKind),
    priority: 3,
  },
  { header: "Location", cell: (p) => text(p.locationCode), sort: (p) => p.locationCode },
  {
    header: "Warehouse",
    cell: (p) => text(p.warehouseCode),
    sort: (p) => p.warehouseCode,
    priority: 3,
  },
  {
    header: "Type",
    cell: (p) => text(p.palletTypeCode),
    sort: (p) => p.palletTypeCode,
    priority: 2,
  },
  {
    header: "Reference",
    cell: (p) => <OneLine>{stockReference(p.reference)}</OneLine>,
    sort: (p) => p.reference,
    priority: 2,
  },
  {
    header: "PO",
    // Board is a lot of sheets from one PO; finished pallets carry none, so their list leaves it out.
    cell: (p) => (p.partKind === "board" ? poRefText(p.poRef) : "—"),
    sort: (p) => (p.partKind === "board" ? p.poRef : null),
  },
  { header: "Quantity", cell: (p) => qty(p.quantity), numeric: true, sort: (p) => p.quantity },
  {
    header: "Unit cost",
    cell: (p) => price(p.unitCost),
    numeric: true,
    sort: (p) => p.unitCost,
    priority: 3,
  },
  {
    header: "Value",
    cell: (p) => money(palletValue(p)),
    numeric: true,
    sort: palletValue,
    csv: (p) => cents(palletValue(p)),
    priority: 1,
  },
  {
    header: "Job",
    cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free"),
    sort: (p) => p.worksOrderNo,
  },
  {
    header: "Created",
    cell: (p) => dateTime(p.createdAt),
    sort: (p) => p.createdAt,
    priority: 2,
  },
];

/** When a pallet was emptied: shown once closed pallets are asked for. */
const closedColumn: Column<StockPallet> = {
  header: "Closed",
  cell: (p) => dateTime(p.closedAt),
  sort: (p) => p.closedAt,
  priority: 1,
};

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost" && c.header !== "Value");

const positiveInt = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** Load tag, on an open pallet's row: board is kept by the sheet and has none. */
const hasLoadTag = (p: StockPallet) => p.partKind !== "board" && p.quantity > 0;

const loadTagColumn: Column<StockPallet> = {
  header: "",
  keep: true,
  cell: (p) =>
    hasLoadTag(p) ? (
      <LoadTagLink
        palletIds={[p.id]}
        label={`Load tag for pallet ${p.id}`}
        size="sm"
        variant="ghost"
      />
    ) : null,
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
 * On a phone a pallet is one cell, what it is and where, with its buttons beside it: nothing is
 * off the side of the screen. The file has `all` columns.
 */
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
          {p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free"}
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
 * The stock the list shows. Left out of the address it is finished boxes, but a pallet's number,
 * a part filter (a part is one kind of stock) or Board to issue (the dashboard's queue) shows whatever they
 * name, so links from a roll's page or the dashboard still find their pallets.
 */
const stockView = (search: {
  readonly stock?: StockView | undefined;
  readonly pallet?: number | undefined;
  readonly part?: number | undefined;
  readonly boardToIssue?: boolean | undefined;
}): StockView =>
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
              const tagged = pallets.filter(hasLoadTag).map((p) => p.id);
              const ticked = tagged.filter((id) => picked.has(id));
              const facts = [
                ...(showCosts ? columns : columnsWithoutCosts).filter(
                  (c) => stock !== "finished" || c.header !== "PO",
                ),
                ...(search.closed ? [closedColumn] : []),
              ];
              const buttons = [
                loadTagColumn,
                ...(canCall("movePallet") ? [palletMoveColumn((p) => setMoving([p]))] : []),
                ...(canCall("splitPallet") ? [splitColumn(setSplitting)] : []),
              ];
              return (
                <>
                  {ticked.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="tabular">{formatInteger(ticked.length)} ticked</span>
                      <LoadTagLink palletIds={ticked.slice(0, MAX_LOAD_TAGS)} size="sm">
                        Print {formatInteger(Math.min(ticked.length, MAX_LOAD_TAGS))} load{" "}
                        {ticked.length === 1 ? "tag" : "tags"}
                      </LoadTagLink>
                      {canCall("movePallets") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setMoving(
                              pallets
                                .filter((p) => hasLoadTag(p) && picked.has(p.id))
                                .slice(0, MAX_PALLET_MOVES),
                            )
                          }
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
                            nos={tagged}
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
