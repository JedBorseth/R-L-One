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
import { Choice } from "@/components/choice";
import { ConfirmDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { useCatchUp } from "@/components/floor/live";
import { PartLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { ReportFigure } from "@/components/report/stock-report";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { StatusBadge } from "@/components/status-badge";
import { unsavedCounts, useCountQueue } from "@/components/stock/count-queue";
import { boardSize, PartNo } from "@/components/stock/part-no";
import { mutationErrorMessage, stockErrors } from "@/components/stock/rpc-errors";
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
import { TickBox } from "@/components/tick-box";
import { only } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { dateTime, label, money, price, qty, todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { countWord } from "@/lib/units";
import { useSave } from "@/lib/use-save";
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

const ImportCountsDialog = openedLater(() =>
  import("@/components/stock/import-counts-dialog").then((m) => m.ImportCountsDialog),
);

export const Route = createFileRoute("/_staff/stock/stocktakes/$stocktakeId")({
  component: StocktakePage,
});

const FILTER_LABELS: Record<LineFilter, string> = {
  all: "All",
  uncounted: "Not counted",
  variances: "Variances",
  moved: "Moved",
};

const amberText = "text-amber-700 dark:text-amber-300";

/** Without `costs.view` the server sends zero costs, so their columns are left out. */
const lineColumns = (
  posted: boolean,
  showCosts: boolean,
  showRefs: boolean,
  /** Opens a line's counts. */
  onCounts: (line: StocktakeLine) => void,
): ReadonlyArray<Column<StocktakeLine>> => [
  column("Location", (l) => l.locationCode),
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
  ...only<Column<StocktakeLine>>(
    showRefs,
    column(
      "Customer ref",
      (l) => l.customerRef,
      (ref) => <OneLine text={ref} className="max-w-36" />,
      { priority: 2 },
    ),
  ),
  { header: "Unit", cell: (l) => countWord(l.unitCode), sort: (l) => l.unitCode, priority: 3 },
  figures("Book", (l) => l.bookQty),
  {
    header: "Now",
    cell: (l) => (
      <span
        className={cn(l.movedSince !== null && amberText)}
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
  column(
    "Variance",
    (l) => l.variance,
    (variance) => (
      <span
        className={cn(
          variance !== null && variance < 0 && "text-critical-ink",
          variance !== null && variance > 0 && "text-emerald-700 dark:text-emerald-300",
        )}
      >
        {signed(variance)}
      </span>
    ),
    { numeric: true },
  ),
  ...only<Column<StocktakeLine>>(
    showCosts,
    column(
      "Unit cost",
      (l) => l.unitCost,
      (cost) =>
        cost === 0 ? (
          <span className={amberText} title="Its stock counts as $0.00. Set a cost on the part.">
            No cost
          </span>
        ) : (
          price(cost)
        ),
      { numeric: true, priority: 2 },
    ),
    figures("Counted value", (l) => l.countedValue, money, { priority: 2 }),
    figures("Variance value", (l) => l.varianceValue, money, { priority: "phone" }),
  ),
  figures("Counts", (l) => l.counts, qty, { priority: 3 }),
  {
    header: "Last counted",
    cell: (l) => dateTime(l.lastCountedAt),
    sort: (l) => l.lastCountedAt?.toISOString(),
    priority: 3,
  },
  column("Counted by", (l) => l.lastCountedBy, oneLine, { priority: 3 }),
  ...only<Column<StocktakeLine>>(
    posted,
    figures("Posted", (l) => l.postedDelta, signed),
  ),
];

/** Every line of the list, whatever is shown of it. */
const csvColumns = (showCosts: boolean): ReadonlyArray<CsvColumn<StocktakeLine>> => [
  { header: "Sheet", value: (l) => l.sheetNo },
  { header: "Location", value: (l) => l.locationCode },
  { header: "Part", value: (l) => l.partNo },
  { header: "Size", value: (l) => boardSize(l.partNo, l.width16ths, l.length16ths) },
  { header: "Description", value: (l) => l.description },
  { header: "Customer ref", value: (l) => l.customerRef },
  { header: "Unit", value: (l) => l.unitCode },
  { header: "Book", value: (l) => l.bookQty },
  { header: "Now", value: (l) => l.currentQty },
  { header: "Counted", value: (l) => l.countedQty },
  { header: "Variance", value: (l) => l.variance },
  ...only<CsvColumn<StocktakeLine>>(
    showCosts,
    { header: "Unit cost", value: (l) => l.unitCost },
    { header: "Counted value", value: (l) => l.countedValue },
    { header: "Variance value", value: (l) => l.varianceValue },
  ),
  { header: "Counts", value: (l) => l.counts },
  { header: "Posted", value: (l) => l.postedDelta },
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
  const canDelete = counting && canCall("deleteStocktakeCount");
  const [filter, setFilter] = useState<LineFilter>("all");
  const [sheet, setSheet] = useState<number | undefined>(undefined);
  const [dialog, setDialog] = useState<"post" | "cancel" | "import" | null>(null);
  const [countsOf, setCountsOf] = useState<number | null>(null);
  const countsLine = stocktake.lines.find((l) => l.id === countsOf);
  const unsaved = unsavedCounts(useCountQueue(stocktake.id).counts).length;
  const lines = stocktake.lines.filter(
    (l) => lineFilters[filter](l) && (sheet === undefined || l.sheetNo === sheet),
  );
  const readPallets = useAtomSet(stocktakePalletsAtom, { mode: "promise" });
  const showing = [
    ...only(sheet !== undefined, `Sheet ${sheet}`),
    ...only(filter !== "all", FILTER_LABELS[filter]),
  ];
  const sheets = countSheets(lines);
  const values = sheetValues(stocktake.lines);
  const progress =
    stocktake.lineCount === 0 ? 0 : (stocktake.countedLines / stocktake.lineCount) * 100;
  const moved = stocktake.lines.filter(lineFilters.moved).length;

  // Material has no customer reference, so its count list has no column for one.
  const showRefs = stocktake.lines.some((l) => l.customerRef !== null);
  const columns = lineColumns(stocktake.status === "posted", showCosts, showRefs, (l) =>
    setCountsOf(l.id),
  );

  const by = (who: string | null) => (who ? ` by ${who}` : "");
  const description = [
    stocktake.description,
    scopeLabels[stocktake.scope],
    stocktake.locationCode ? `Location ${stocktake.locationCode}` : "Every location",
    ...only(stocktake.customerCode !== null, `Customer ${stocktake.customerCode}`),
    `Frozen ${dateTime(stocktake.frozenAt)}${by(stocktake.createdBy)}`,
    ...only(
      stocktake.postedAt !== null,
      `Posted ${dateTime(stocktake.postedAt)}${by(stocktake.postedBy)}`,
    ),
  ].join(" · ");

  const exportCsv = () =>
    downloadCsv(
      `stocktake-${stocktake.id}-${todayIso()}.csv`,
      csvOf(csvColumns(showCosts), stocktake.lines),
    );
  const closeDialog = () => setDialog(null);
  const countPage = {
    to: "/stock/stocktakes/$stocktakeId/count",
    params: { stocktakeId: String(stocktake.id) },
  } as const;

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
              <Link {...countPage}>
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
            <p className={cn("text-sm", amberText)}>
              Stock moved on {qty(moved)} {moved === 1 ? "line" : "lines"} after{" "}
              {moved === 1 ? "it was" : "they were"} counted, or since the list was frozen if not
              counted. Posting sets stock to the count, so a count taken before the movement would
              undo it: count those lines again (the Moved filter shows them). Posting asks about
              each one.
            </p>
          )}
          {counting && unsaved > 0 && (
            <p className={cn("text-sm", amberText)}>
              {qty(unsaved)} {unsaved === 1 ? "count" : "counts"} typed on this device{" "}
              {unsaved === 1 ? "is" : "are"} not saved yet.{" "}
              <Link {...countPage} className="underline underline-offset-4">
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
              <Choice
                value={sheet === undefined ? "all" : String(sheet)}
                onChange={(value) => setSheet(value === "all" ? undefined : Number(value))}
                options={[
                  ["all", "Every sheet"],
                  ...Array.from({ length: stocktake.sheets }, (_, i) => i + 1).map(
                    (n) => [String(n), <>Sheet {n}</>] as const,
                  ),
                ]}
                size="sm"
                className="w-40"
                aria-label="Count sheet"
              />
            )}
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={filter}
              onValueChange={(value) => value && setFilter(value as LineFilter)}
            >
              {Object.entries(FILTER_LABELS).map(([value, name]) => (
                <ToggleGroupItem key={value} value={value}>
                  {name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        }
      >
        {stocktake.sheets === 0 || lines.length === 0 ? (
          <>
            <DataTable
              rows={lines}
              columns={columns}
              rowKey={(l) => l.id}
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
                  columns={columns}
                  rowKey={(l) => l.id}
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
              <CountsTable counts={counts} canChange={canDelete} />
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
          canChange={canDelete}
          onClose={() => setCountsOf(null)}
        />
      )}
      <PostDialog stocktake={stocktake} open={dialog === "post"} onClose={closeDialog} />
      <CancelDialog stocktake={stocktake} open={dialog === "cancel"} onClose={closeDialog} />
      <ImportCountsDialog stocktake={stocktake} open={dialog === "import"} onClose={closeDialog} />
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

interface StocktakeDialogProps {
  readonly stocktake: StocktakeDetail;
  readonly open: boolean;
  readonly onClose: () => void;
}

function PostDialog({ stocktake, open, onClose }: StocktakeDialogProps) {
  const post = useSave(postStocktakeAtom, stocktakeAndStockKeys, stockErrors);
  const showCosts = useAccess().can("costs.view");
  const [zeroUncounted, setZeroUncounted] = useState(false);
  /** The moved lines ticked, each with the stock it had then: ticked of another figure, it isn't. */
  const [ticked, setTicked] = useState<ReadonlyMap<number, number>>(new Map());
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
    const saved = await post.run({
      id: stocktake.id,
      ...(zeroUncounted ? { zeroUncounted: true } : {}),
      ...(moved.length > 0
        ? {
            confirmMoved: moved
              .filter(isTicked)
              .map((l) => ({ lineId: l.id, currentQty: l.currentQty })),
          }
        : {}),
    });
    if (!saved) return;
    const changed = saved.value.lines.filter((l) => l.postedDelta !== null && l.postedDelta !== 0);
    toast.success(`Stocktake ${stocktake.id} posted`, {
      description: `${qty(changed.length)} stock ${changed.length === 1 ? "adjustment" : "adjustments"} made.`,
    });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHead title="Post adjustments">
          Sets stock on every counted line to its count, from the stock there now, as stocktake
          movements in the stock audit. This cannot be undone; a later stocktake or adjustment
          corrects it.
        </DialogHead>
        <div className="space-y-3 text-sm">
          <p>
            {qty(stocktake.varianceLines)}{" "}
            {stocktake.varianceLines === 1 ? "line differs" : "lines differ"} from the stock there
            now{showCosts ? `, worth ${money(stocktake.varianceValue)}` : ""}.
          </p>
          {uncounted > 0 && (
            <TickBox
              className="items-start"
              labelClassName="leading-snug"
              checked={zeroUncounted}
              onChange={setZeroUncounted}
              label={
                <>
                  Count the {qty(uncounted)} uncounted {uncounted === 1 ? "line" : "lines"} as zero
                  (otherwise their stock is left as it is)
                </>
              }
            />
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
          <Refusal message={post.error} />
        </div>
        <DialogButtons
          onCancel={onClose}
          cancel="Keep counting"
          save={
            <>
              <CheckCheckIcon />
              Post {qty(stocktake.varianceLines + (zeroUncounted ? zeroed.length : 0))} adjustments
            </>
          }
          disabled={post.busy || !moved.every(isTicked)}
          onSave={submit}
        />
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

function CancelDialog({ stocktake, open, onClose }: StocktakeDialogProps) {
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
