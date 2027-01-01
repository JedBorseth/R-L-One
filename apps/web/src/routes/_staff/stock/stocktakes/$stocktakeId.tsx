import { useAtomSet } from "@effect/atom-react";
import type { StocktakeDetail, StocktakeLine } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  ArrowLeftIcon,
  CheckCheckIcon,
  DownloadIcon,
  ScanBarcodeIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { useCatchUp } from "@/components/floor/live";
import { PartLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { ReportFigure } from "@/components/report/stock-report";
import { StatusBadge } from "@/components/status-badge";
import { unsavedCounts, useCountQueue } from "@/components/stock/count-queue";
import { ImportCountsDialog } from "@/components/stock/import-counts-dialog";
import { boardSize, PartNo } from "@/components/stock/part-no";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import {
  CountsTable,
  LineCountsDialog,
  parseStocktakeId,
  StocktakeNotFound,
  scopeLabels,
} from "@/components/stock/stocktake";
import {
  countSheets,
  type LineFilter,
  lineFilters,
  type SheetValue,
  sheetValues,
  signed,
} from "@/components/stock/stocktake-sheets";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { downloadCsv, toCsv } from "@/lib/csv";
import { dateTime, label, money, price, qty, todayIso } from "@/lib/format";
import { countWord } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  cancelStocktakeAtom,
  postStocktakeAtom,
  stocktakeAndStockKeys,
  stocktakeAtom,
  stocktakeCountsAtom,
  stocktakeKey,
  stocktakePalletsAtom,
} from "@/rpc/stocktakes";

export const Route = createFileRoute("/_staff/stock/stocktakes/$stocktakeId")({
  component: StocktakePage,
});

const FILTER_LABELS: Record<Exclude<LineFilter, "all">, string> = {
  uncounted: "Not counted",
  variances: "Variances",
  moved: "Moved",
};

/** Without `costs.view` the server sends zero costs, so their columns are left out. */
const lineColumns = (
  posted: boolean,
  showCosts: boolean,
  showRefs: boolean,
  /** Opens a line's counts. */
  onCounts: (line: StocktakeLine) => void,
): ReadonlyArray<Column<StocktakeLine>> => [
  { header: "Location", cell: (l) => l.locationCode, sort: (l) => l.locationCode },
  {
    header: "Part",
    cell: (l) => (
      <span className="flex items-center gap-1.5">
        <PartLink partId={l.partId}>
          <PartNo partNo={l.partNo} width16ths={l.width16ths} length16ths={l.length16ths} plain />
        </PartLink>
        {l.addedDuringCount && (
          <span className="text-muted-foreground text-xs" title="Found during the count">
            found
          </span>
        )}
      </span>
    ),
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    className: fillColumn,
    cell: (l) => <OneLine fill text={l.description} />,
    sort: (l) => l.description,
  },
  ...(showRefs
    ? [
        {
          header: "Customer ref",
          priority: 2 as const,
          cell: (l: StocktakeLine) => <OneLine text={l.customerRef} className="max-w-36" />,
          sort: (l: StocktakeLine) => l.customerRef,
        },
      ]
    : []),
  { header: "Unit", cell: (l) => countWord(l.unitCode), sort: (l) => l.unitCode, priority: 3 },
  { header: "Book", cell: (l) => qty(l.bookQty), numeric: true, sort: (l) => l.bookQty },
  {
    header: "Now",
    cell: (l) => (
      <span
        className={cn(l.movedSince !== null && "text-amber-700 dark:text-amber-300")}
        title={
          l.movedSince !== null
            ? `Stock moved ${dateTime(l.movedSince.at)}, after ${l.countedQty === null ? "the list was frozen" : "it was counted"}`
            : l.currentQty !== l.bookQty && !posted
              ? "Stock moved since the list was frozen"
              : undefined
        }
      >
        {qty(l.currentQty)}
      </span>
    ),
    numeric: true,
    sort: (l) => l.currentQty,
  },
  {
    header: "Counted",
    cell: (l) =>
      l.countedQty === null ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <button
          type="button"
          className="decoration-muted-foreground/50 underline underline-offset-4 print:no-underline"
          aria-label={`${qty(l.countedQty)}: counts of ${l.partNo} at ${l.locationCode}`}
          onClick={() => onCounts(l)}
        >
          {qty(l.countedQty)}
        </button>
      ),
    numeric: true,
    sort: (l) => l.countedQty,
  },
  {
    header: "Variance",
    cell: (l) => (
      <span
        className={cn(
          l.variance !== null && l.variance < 0 && "text-critical-ink",
          l.variance !== null && l.variance > 0 && "text-emerald-700 dark:text-emerald-300",
        )}
      >
        {signed(l.variance)}
      </span>
    ),
    numeric: true,
    sort: (l) => l.variance,
  },
  ...(showCosts
    ? [
        {
          header: "Unit cost",
          cell: (l: StocktakeLine) =>
            l.unitCost === 0 ? (
              <span
                className="text-amber-700 dark:text-amber-300"
                title="Its stock counts as $0.00. Set a cost on the part."
              >
                No cost
              </span>
            ) : (
              price(l.unitCost)
            ),
          numeric: true,
          sort: (l: StocktakeLine) => l.unitCost,
          priority: 2 as const,
        },
        {
          header: "Counted value",
          cell: (l: StocktakeLine) => money(l.countedValue),
          numeric: true,
          sort: (l: StocktakeLine) => l.countedValue,
          priority: 2 as const,
        },
        {
          header: "Variance value",
          cell: (l: StocktakeLine) => money(l.varianceValue),
          numeric: true,
          sort: (l: StocktakeLine) => l.varianceValue,
          priority: 1 as const,
        },
      ]
    : []),
  {
    header: "Counts",
    cell: (l) => qty(l.counts),
    numeric: true,
    sort: (l) => l.counts,
    priority: 3,
  },
  {
    header: "Last counted",
    cell: (l) => dateTime(l.lastCountedAt),
    sort: (l) => l.lastCountedAt?.toISOString(),
    priority: 3,
  },
  {
    header: "Counted by",
    cell: (l) => <OneLine>{l.lastCountedBy}</OneLine>,
    sort: (l) => l.lastCountedBy,
    priority: 3,
  },
  ...(posted
    ? [
        {
          header: "Posted",
          cell: (l: StocktakeLine) => signed(l.postedDelta),
          numeric: true,
          sort: (l: StocktakeLine) => l.postedDelta,
        },
      ]
    : []),
];

function StocktakePage() {
  const { stocktakeId } = Route.useParams();
  const id = parseStocktakeId(stocktakeId);
  if (id === null) return <StocktakeNotFound id={stocktakeId} />;
  return <StocktakeLoader id={id} />;
}

/** Counters on other devices add counts until it is posted or cancelled. */
const isCounting = (stocktake: StocktakeDetail) => stocktake.status === "counting";

function StocktakeLoader({ id }: { readonly id: number }) {
  const atom = stocktakeAtom(id);
  useCatchUp(atom, { while: isCounting });
  return (
    <QueryView atom={atom} loading={<DetailPageSkeleton title={`Stocktake ${id}`} />}>
      {(stocktake) => <StocktakeView stocktake={stocktake} />}
    </QueryView>
  );
}

function StocktakeView({ stocktake }: { readonly stocktake: StocktakeDetail }) {
  const counting = isCounting(stocktake);
  const { can, canCall } = useAccess();
  const showCosts = can("costs.view");
  const canCount = counting && canCall("recordStocktakeCount");
  const canImport = counting && canCall("importStocktakeCounts");
  const canCancel = counting && canCall("cancelStocktake");
  const canPost = counting && canCall("postStocktake");
  const [filter, setFilter] = useState<LineFilter>("all");
  const [sheet, setSheet] = useState<number | undefined>(undefined);
  const [dialog, setDialog] = useState<"post" | "cancel" | "import" | null>(null);
  const [countsOf, setCountsOf] = useState<number | null>(null);
  const countsLine = stocktake.lines.find((l) => l.id === countsOf);
  const unsaved = unsavedCounts(useCountQueue(stocktake.id).counts).length;
  const columns = (showRefs: boolean) =>
    lineColumns(stocktake.status === "posted", showCosts, showRefs, (l) => setCountsOf(l.id));

  const lines = stocktake.lines.filter(
    (l) => lineFilters[filter](l) && (sheet === undefined || l.sheetNo === sheet),
  );
  const readPallets = useAtomSet(stocktakePalletsAtom, { mode: "promise" });
  const showing = [
    ...(sheet === undefined ? [] : [`Sheet ${sheet}`]),
    ...(filter === "all" ? [] : [FILTER_LABELS[filter]]),
  ];
  const sheets = countSheets(lines);
  const values = sheetValues(stocktake.lines);
  const progress =
    stocktake.lineCount === 0 ? 0 : (stocktake.countedLines / stocktake.lineCount) * 100;
  const moved = stocktake.lines.filter(lineFilters.moved).length;

  // Material has no customer reference, so its count list has no column for one.
  const showRefs = stocktake.lines.some((l) => l.customerRef !== null);

  const description = [
    stocktake.description,
    scopeLabels[stocktake.scope],
    stocktake.locationCode ? `Location ${stocktake.locationCode}` : "Every location",
    ...(stocktake.customerCode ? [`Customer ${stocktake.customerCode}`] : []),
    `Frozen ${dateTime(stocktake.frozenAt)}${stocktake.createdBy ? ` by ${stocktake.createdBy}` : ""}`,
    ...(stocktake.postedAt
      ? [
          `Posted ${dateTime(stocktake.postedAt)}${stocktake.postedBy ? ` by ${stocktake.postedBy}` : ""}`,
        ]
      : []),
  ].join(" · ");

  const exportCsv = () =>
    downloadCsv(
      `stocktake-${stocktake.id}-${todayIso()}.csv`,
      toCsv(
        [
          "Sheet",
          "Location",
          "Part",
          "Size",
          "Description",
          "Customer ref",
          "Unit",
          "Book",
          "Now",
          "Counted",
          "Variance",
          ...(showCosts ? ["Unit cost", "Counted value", "Variance value"] : []),
          "Counts",
          "Posted",
        ],
        stocktake.lines.map((l) => [
          l.sheetNo,
          l.locationCode,
          l.partNo,
          boardSize(l.partNo, l.width16ths, l.length16ths),
          l.description,
          l.customerRef,
          l.unitCode,
          l.bookQty,
          l.currentQty,
          l.countedQty,
          l.variance,
          ...(showCosts ? [l.unitCost, l.countedValue, l.varianceValue] : []),
          l.counts,
          l.postedDelta,
        ]),
      ),
    );

  return (
    <Page
      title={
        <span className="flex flex-wrap items-center gap-3">
          Stocktake {stocktake.id}
          <StatusBadge status={stocktake.status} />
        </span>
      }
      description={description}
      actions={
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="ghost" asChild>
            <Link to="/stock/stocktakes">
              <ArrowLeftIcon />
              Stocktakes
            </Link>
          </Button>
          {canCount && (
            <Button asChild>
              <Link
                to="/stock/stocktakes/$stocktakeId/count"
                params={{ stocktakeId: String(stocktake.id) }}
              >
                <ScanBarcodeIcon />
                Count
              </Link>
            </Button>
          )}
          {counting && (
            <PrintPdfDialog
              label="Count sheets"
              title={`Stocktake ${stocktake.id} count sheets`}
              fileName={`stocktake-${stocktake.id}-count-sheets-${todayIso()}`}
              make={async () => {
                const [pallets, render] = await Promise.all([
                  readPallets({ payload: { id: stocktake.id } }),
                  import("@/components/pdf/report/render"),
                ]);
                return render.renderCountSheetsPdf({ stocktake, pallets, lines, showing });
              }}
            />
          )}
          <PrintPdfDialog
            title={`Stocktake ${stocktake.id}`}
            fileName={`stocktake-${stocktake.id}-${todayIso()}`}
            make={() =>
              import("@/components/pdf/report/render").then((m) =>
                m.renderStocktakePdf({
                  stocktake,
                  description,
                  status: label(stocktake.status),
                  lines,
                  showing,
                  showCosts,
                }),
              )
            }
          />
          <Button variant="outline" onClick={exportCsv}>
            <DownloadIcon />
            Export CSV
          </Button>
          {canImport && (
            <Button variant="outline" onClick={() => setDialog("import")}>
              <UploadIcon />
              Import counts
            </Button>
          )}
          {canCancel && (
            <Button variant="outline" onClick={() => setDialog("cancel")}>
              <XIcon />
              Cancel stocktake
            </Button>
          )}
          {canPost && (
            <Button onClick={() => setDialog("post")}>
              <CheckCheckIcon />
              Post adjustments
            </Button>
          )}
        </div>
      }
    >
      <Section title="Progress">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-8">
            <ReportFigure
              label="Lines counted"
              value={`${qty(stocktake.countedLines)} of ${qty(stocktake.lineCount)}`}
            />
            <ReportFigure label="Lines with a variance" value={qty(stocktake.varianceLines)} />
            {showCosts && (
              <>
                <ReportFigure label="Variance value" value={money(stocktake.varianceValue)} />
                <ReportFigure label="Book value" value={money(stocktake.bookValue)} />
                <ReportFigure label="Counted value" value={money(stocktake.countedValue)} />
              </>
            )}
            <ReportFigure label="Counters" value={qty(stocktake.counters)} />
          </div>
          <div
            role="progressbar"
            aria-label="Lines counted"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            className="bg-primary/20 h-2 w-full overflow-hidden rounded-full print:hidden"
          >
            <div className="bg-primary h-full transition-all" style={{ width: `${progress}%` }} />
          </div>
          {counting && moved > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Stock moved on {qty(moved)} {moved === 1 ? "line" : "lines"} after{" "}
              {moved === 1 ? "it was" : "they were"} counted, or since the list was frozen if not
              counted. Posting sets stock to the count, so a count taken before the movement would
              undo it: count those lines again (the Moved filter shows them). Posting asks about
              each one.
            </p>
          )}
          {counting && unsaved > 0 && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {qty(unsaved)} {unsaved === 1 ? "count" : "counts"} typed on this device{" "}
              {unsaved === 1 ? "is" : "are"} not saved yet.{" "}
              <Link
                to="/stock/stocktakes/$stocktakeId/count"
                params={{ stocktakeId: String(stocktake.id) }}
                className="underline underline-offset-4"
              >
                Open the count screen
              </Link>{" "}
              to see why.
            </p>
          )}
        </div>
      </Section>
      <Section
        title="Count list"
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {stocktake.sheets > 1 && (
              <Select
                value={sheet === undefined ? "all" : String(sheet)}
                onValueChange={(value) => setSheet(value === "all" ? undefined : Number(value))}
              >
                <SelectTrigger size="sm" className="w-40" aria-label="Count sheet">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Every sheet</SelectItem>
                  {Array.from({ length: stocktake.sheets }, (_, i) => i + 1).map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      Sheet {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={filter}
              onValueChange={(value) => value && setFilter(value as LineFilter)}
            >
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              <ToggleGroupItem value="uncounted">Not counted</ToggleGroupItem>
              <ToggleGroupItem value="variances">Variances</ToggleGroupItem>
              <ToggleGroupItem value="moved">Moved</ToggleGroupItem>
            </ToggleGroup>
          </div>
        }
      >
        {stocktake.sheets === 0 || lines.length === 0 ? (
          <>
            <DataTable
              rows={lines}
              columns={columns(showRefs)}
              rowKey={(l) => l.id}
              printAll
              empty={
                filter === "all" && sheet === undefined
                  ? "Nothing on the count list."
                  : `No lines are ${label(filter === "all" ? "on this sheet" : filter).toLowerCase()}.`
              }
            />
            {/* A count list with no sheets that is all found stock: its one subtotal. */}
            {showCosts &&
              stocktake.sheets === 0 &&
              stocktake.lines.length > 0 &&
              stocktake.lines.every((l) => l.addedDuringCount) && (
                <SheetValueLine found value={values.get(null)} filtered={filter !== "all"} />
              )}
          </>
        ) : (
          <div className="space-y-6">
            {sheets.map(({ sheetNo, lines: sheetLines }, i) => (
              <section
                key={sheetNo ?? "found"}
                aria-label={sheetNo === null ? "Found during the count" : `Count sheet ${sheetNo}`}
                className={cn("space-y-2", i > 0 && "print:break-before-page")}
              >
                <h3 className="text-sm font-semibold">
                  {sheetNo === null
                    ? "Found during the count"
                    : `Count sheet ${sheetNo} of ${stocktake.sheets}`}
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    · Stocktake {stocktake.id} · {sheetLines[0]?.locationCode}
                  </span>
                </h3>
                <DataTable
                  rows={sheetLines}
                  columns={columns(showRefs)}
                  rowKey={(l) => l.id}
                  printAll
                  empty="Nothing on this sheet."
                />
                {showCosts && (
                  <SheetValueLine
                    found={sheetNo === null}
                    value={values.get(sheetNo)}
                    filtered={filter !== "all"}
                  />
                )}
              </section>
            ))}
          </div>
        )}
      </Section>
      <Section title="Latest counts" className="print:hidden">
        <QueryView atom={stocktakeCountsAtom(stocktake.id)}>
          {(counts) => (
            <>
              <CountsTable
                counts={counts}
                canChange={counting && canCall("deleteStocktakeCount")}
              />
              {counts.length >= 50 && (
                <p className="text-muted-foreground mt-2 text-sm">
                  The latest 50. For any other, click its line's Counted figure above.
                </p>
              )}
            </>
          )}
        </QueryView>
      </Section>
      {countsLine && (
        <LineCountsDialog
          line={countsLine}
          stocktakeId={stocktake.id}
          canChange={counting && canCall("deleteStocktakeCount")}
          onClose={() => setCountsOf(null)}
        />
      )}
      <PostDialog stocktake={stocktake} open={dialog === "post"} onClose={() => setDialog(null)} />
      <CancelDialog
        stocktake={stocktake}
        open={dialog === "cancel"}
        onClose={() => setDialog(null)}
      />
      <ImportCountsDialog
        stocktake={stocktake}
        open={dialog === "import"}
        onClose={() => setDialog(null)}
      />
    </Page>
  );
}

/** A count sheet's valuation under its lines: what the book stock and the count are worth. */
function SheetValueLine({
  found,
  value,
  filtered,
}: {
  /** The group of stock found during the count, which is on no sheet. */
  readonly found: boolean;
  readonly value: SheetValue | undefined;
  /** A filter hides some of the sheet's lines; the values still cover them all. */
  readonly filtered: boolean;
}) {
  if (!value) return null;
  const label = found ? "Found stock value" : "Sheet value";
  const scope = found ? "every line found" : "every line on the sheet";
  return (
    <p className="text-right text-sm tabular-nums">
      <span className="text-muted-foreground">{filtered ? `${label} (${scope})` : label}:</span>{" "}
      book {money(value.book)} · counted {money(value.counted)} · variance {money(value.variance)}
    </p>
  );
}

function PostDialog({
  stocktake,
  open,
  onClose,
}: {
  readonly stocktake: StocktakeDetail;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const post = useAtomSet(postStocktakeAtom, { mode: "promiseExit" });
  const showCosts = useAccess().can("costs.view");
  const [zeroUncounted, setZeroUncounted] = useState(false);
  /** The moved lines ticked, each with the stock it had then: ticked of another figure, it isn't. */
  const [ticked, setTicked] = useState<ReadonlyMap<number, number>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const uncounted = stocktake.lineCount - stocktake.countedLines;
  // Lines that will post and whose stock moved after they were counted.
  const moved = stocktake.lines.filter(
    (l) => (l.countedQty !== null || zeroUncounted) && lineFilters.moved(l),
  );
  const isTicked = (l: StocktakeLine) => ticked.get(l.id) === l.currentQty;
  const missed = stocktake.lines.filter((l) => l.missedPallets > 0);
  const uncosted = showCosts
    ? stocktake.lines.filter((l) => (l.countedQty ?? 0) > 0 && l.unitCost === 0)
    : [];
  const zeroed = stocktake.lines.filter((l) => l.countedQty === null && l.currentQty !== 0);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const exit = await post({
      payload: {
        id: stocktake.id,
        ...(zeroUncounted ? { zeroUncounted: true } : {}),
        ...(moved.length > 0
          ? {
              confirmMoved: moved
                .filter(isTicked)
                .map((l) => ({ lineId: l.id, currentQty: l.currentQty })),
            }
          : {}),
      },
      reactivityKeys: stocktakeAndStockKeys,
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const changed = exit.value.lines.filter((l) => l.postedDelta !== null && l.postedDelta !== 0);
      toast.success(`Stocktake ${stocktake.id} posted`, {
        description: `${qty(changed.length)} stock ${changed.length === 1 ? "adjustment" : "adjustments"} made.`,
      });
      onClose();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Post adjustments</DialogTitle>
          <DialogDescription>
            Sets stock on every counted line to its count, from the stock there now, as stocktake
            movements in the stock audit. This cannot be undone; a later stocktake or adjustment
            corrects it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p>
            {qty(stocktake.varianceLines)}{" "}
            {stocktake.varianceLines === 1 ? "line differs" : "lines differ"} from the stock there
            now{showCosts ? `, worth ${money(stocktake.varianceValue)}` : ""}.
          </p>
          {uncounted > 0 && (
            <div className="flex items-start gap-2">
              <Checkbox
                id="zero-uncounted"
                checked={zeroUncounted}
                onCheckedChange={(next) => setZeroUncounted(next === true)}
              />
              <Label htmlFor="zero-uncounted" className="leading-snug font-normal">
                Count the {qty(uncounted)} uncounted {uncounted === 1 ? "line" : "lines"} as zero
                (otherwise their stock is left as it is)
              </Label>
            </div>
          )}
          {missed.length > 0 && (
            <div className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5">
              <p className="font-medium">
                {missed.length === 1 ? "A line was" : `${qty(missed.length)} lines were`} counted
                pallet by pallet with pallets missed. Posting empties the missed ones:
              </p>
              <ShortList
                items={missed.map(
                  (l) =>
                    `${lineName(l)} at ${l.locationCode}: ${qty(l.missedPallets)} ${l.missedPallets === 1 ? "pallet" : "pallets"} not counted`,
                )}
              />
            </div>
          )}
          {uncosted.length > 0 && (
            <div className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5">
              <p className="font-medium">
                {uncosted.length === 1
                  ? "1 counted line has"
                  : `${qty(uncosted.length)} counted lines have`}{" "}
                no cost, so {uncosted.length === 1 ? "its" : "their"} stock adds $0.00 to the value.
                Set a cost on the part:
              </p>
              <ShortList
                items={uncosted.map((l) => (
                  <PartLink key={l.id} partId={l.partId}>
                    {lineName(l)}
                  </PartLink>
                ))}
              />
            </div>
          )}
          {moved.length > 0 && (
            <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5">
              <p className="font-medium">
                Stock moved after the count on {qty(moved.length)}{" "}
                {moved.length === 1 ? "line" : "lines"}. Posting sets stock to the count, so a count
                from before the movement would undo it. Count {moved.length === 1 ? "it" : "them"}{" "}
                again, or tick each one whose count is what is there now:
              </p>
              <ul className="grid max-h-64 gap-3 overflow-y-auto">
                {moved.map((l) => (
                  <MovedLine
                    key={l.id}
                    line={l}
                    ticked={isTicked(l)}
                    onTick={(on) => {
                      const next = new Map(ticked);
                      if (on) next.set(l.id, l.currentQty);
                      else next.delete(l.id);
                      setTicked(next);
                    }}
                  />
                ))}
              </ul>
            </div>
          )}
          <Refusal message={error} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep counting
          </Button>
          <Button onClick={() => void submit()} disabled={saving || !moved.every(isTicked)}>
            <CheckCheckIcon />
            Post {qty(stocktake.varianceLines + (zeroUncounted ? zeroed.length : 0))} adjustments
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A line whose stock moved after it was counted: the figures, and its own tick. */
function MovedLine({
  line: l,
  ticked,
  onTick,
}: {
  readonly line: StocktakeLine;
  readonly ticked: boolean;
  readonly onTick: (on: boolean) => void;
}) {
  if (l.movedSince === null) return null;
  const net = l.currentQty - l.movedSince.before;
  const becomes = l.countedQty ?? 0;
  return (
    <li className="flex items-start gap-2">
      <Checkbox
        id={`moved-${l.id}`}
        className="mt-0.5"
        checked={ticked}
        onCheckedChange={(next) => onTick(next === true)}
      />
      <Label htmlFor={`moved-${l.id}`} className="block leading-snug font-normal">
        <span className="font-medium">
          {lineName(l)} at {l.locationCode}: {qty(becomes)} is there now
        </span>
        <span className="block">
          {l.countedQty === null
            ? "Not counted, so posted as 0."
            : `Counted ${qty(l.countedQty)}${l.lastCountedAt ? ` (${dateTime(l.lastCountedAt)})` : ""}.`}{" "}
          {net === 0
            ? `Its pallets changed after that, last ${dateTime(l.movedSince.at)}; stock is still ${qty(l.currentQty)}`
            : `Stock went from ${qty(l.movedSince.before)} to ${qty(l.currentQty)} (${signed(net)}); last moved ${dateTime(l.movedSince.at)}`}
          ; posting makes it {qty(becomes)}.
        </span>
      </Label>
    </li>
  );
}

/** A line in a sentence: a board sheet's size with its part number, else the part number. */
const lineName = (l: StocktakeLine) => {
  const size = boardSize(l.partNo, l.width16ths, l.length16ths);
  return size === null ? l.partNo : `${size} (${l.partNo})`;
};

/** Every item of a warning, scrolling when there are many. */
function ShortList({ items }: { readonly items: ReadonlyArray<ReactNode> }) {
  return (
    <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-5">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

function CancelDialog({
  stocktake,
  open,
  onClose,
}: {
  readonly stocktake: StocktakeDetail;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const cancel = useAtomSet(cancelStocktakeAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={`Cancel stocktake ${stocktake.id}?`}
      description="Its counts are kept for reference but nothing is posted, and its parts can go on a new stocktake."
      cancelLabel="Keep it"
      confirmLabel="Cancel stocktake"
      failureMessage={(exit) => (Exit.isFailure(exit) ? mutationErrorMessage(exit.cause) : null)}
      onConfirm={async () => {
        const exit = await cancel({
          payload: { id: stocktake.id },
          reactivityKeys: [stocktakeKey],
        });
        if (Exit.isSuccess(exit)) {
          toast.success(`Stocktake ${stocktake.id} cancelled`);
          void navigate({ to: "/stock/stocktakes" });
        }
        return exit;
      }}
    />
  );
}
