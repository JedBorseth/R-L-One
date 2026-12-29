import { useAtomSet } from "@effect/atom-react";
import type { StocktakeDetail, StocktakeLine } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  ArrowLeftIcon,
  CheckCheckIcon,
  DownloadIcon,
  PrinterIcon,
  ScanBarcodeIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { useCatchUp } from "@/components/floor/live";
import { PartLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PrintStyles } from "@/components/print/print-page";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { REPORT_PAGE } from "@/components/report/report";
import { ReportFigure } from "@/components/report/stock-report";
import { StatusBadge } from "@/components/status-badge";
import { FormAlert } from "@/components/stock/form-alert";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import {
  CountsTable,
  parseCountRows,
  parseStocktakeId,
  StocktakeNotFound,
  scopeLabels,
} from "@/components/stock/stocktake";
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
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { downloadCsv, toCsv } from "@/lib/csv";
import { dateTime, label, money, price, qty, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  cancelStocktakeAtom,
  importCountsAtom,
  postStocktakeAtom,
  stocktakeAndStockKeys,
  stocktakeAtom,
  stocktakeCountsAtom,
  stocktakeKey,
} from "@/rpc/stocktakes";

export const Route = createFileRoute("/_staff/stock/stocktakes/$stocktakeId")({
  component: StocktakePage,
});

type LineFilter = "all" | "uncounted" | "variances" | "moved";

const lineFilters: Record<LineFilter, (line: StocktakeLine) => boolean> = {
  all: () => true,
  uncounted: (l) => l.countedQty === null,
  variances: (l) => l.variance !== null && l.variance !== 0,
  moved: (l) => l.currentQty !== l.bookQty,
};

/** Lines grouped by count sheet, in sheet order; stock found during the count comes last. */
const countSheets = (lines: ReadonlyArray<StocktakeLine>) => {
  const groups = new Map<number | null, Array<StocktakeLine>>();
  for (const line of lines) {
    const group = groups.get(line.sheetNo);
    if (group) group.push(line);
    else groups.set(line.sheetNo, [line]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER))
    .map(([sheetNo, sheetLines]) => ({ sheetNo, lines: sheetLines }));
};

/**
 * A quantity (2 decimals) times a unit cost (4 decimals) in whole millionths of a dollar, so a
 * sheet's sum is exact and rounds to the same cent as the server's figures above it.
 */
const micros = (quantity: number, unitCost: number) =>
  Math.round(quantity * 100) * Math.round(unitCost * 10_000);

/** Millionths of a dollar to the cent, half away from zero as the server rounds; never a negative zero. */
const cents = (value: number) => {
  const abs = Math.abs(value);
  const whole = (abs - (abs % 10_000)) / 10_000 + (abs % 10_000 >= 5_000 ? 1 : 0);
  return (Math.sign(value) * whole) / 100 + 0;
};

interface SheetValue {
  /** The frozen book stock. */
  readonly book: number;
  /** The stock counted; `null` while nothing on the sheet is counted. */
  readonly counted: number | null;
  readonly variance: number;
}

/**
 * What each count sheet is worth at book unit cost, as the old system's stocktake valuations
 * (`PCKp029`, `PCKp030`) total it: every line on the sheet, whatever the filter shows. Stock
 * found during the count is under `null`.
 */
const sheetValues = (lines: ReadonlyArray<StocktakeLine>) => {
  const sums = new Map<number | null, { book: number; counted: number | null; variance: number }>();
  for (const line of lines) {
    const sum = sums.get(line.sheetNo) ?? { book: 0, counted: null, variance: 0 };
    sum.book += micros(line.bookQty, line.unitCost);
    if (line.countedQty !== null) {
      sum.counted = (sum.counted ?? 0) + micros(line.countedQty, line.unitCost);
    }
    sum.variance += micros(line.variance ?? 0, line.unitCost);
    sums.set(line.sheetNo, sum);
  }
  const values = new Map<number | null, SheetValue>();
  for (const [sheetNo, sum] of sums) {
    values.set(sheetNo, {
      book: cents(sum.book),
      counted: sum.counted === null ? null : cents(sum.counted),
      variance: cents(sum.variance),
    });
  }
  return values;
};

const signed = (value: number | null) =>
  value === null ? "—" : value > 0 ? `+${qty(value)}` : qty(value);

/** Without `costs.view` the server sends zero costs, so their columns are left out. */
const lineColumns = (
  posted: boolean,
  showCosts: boolean,
  showRefs: boolean,
): ReadonlyArray<Column<StocktakeLine>> => [
  { header: "Location", cell: (l) => l.locationCode, sort: (l) => l.locationCode },
  {
    header: "Part",
    cell: (l) => (
      <span className="flex items-center gap-1.5">
        <PartLink partId={l.partId}>{l.partNo}</PartLink>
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
  { header: "Unit", cell: (l) => l.unitCode, sort: (l) => l.unitCode, priority: 3 },
  { header: "Book", cell: (l) => qty(l.bookQty), numeric: true, sort: (l) => l.bookQty },
  {
    header: "Now",
    cell: (l) => (
      <span
        className={cn(
          l.currentQty !== l.bookQty && !posted && "text-amber-700 dark:text-amber-300",
        )}
        title={l.currentQty !== l.bookQty ? "Stock moved since the list was frozen" : undefined}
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
      l.countedQty === null ? <span className="text-muted-foreground">—</span> : qty(l.countedQty),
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
          cell: (l: StocktakeLine) => price(l.unitCost),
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

  const lines = stocktake.lines.filter(
    (l) => lineFilters[filter](l) && (sheet === undefined || l.sheetNo === sheet),
  );
  const sheets = countSheets(lines);
  const values = sheetValues(stocktake.lines);
  const progress =
    stocktake.lineCount === 0 ? 0 : (stocktake.countedLines / stocktake.lineCount) * 100;
  const moved = stocktake.lines.filter(lineFilters.moved).length;

  // Material has no customer reference, so its count list has no column for one.
  const showRefs = stocktake.lines.some((l) => l.customerRef !== null);

  const exportCsv = () =>
    downloadCsv(
      `stocktake-${stocktake.id}-${todayIso()}.csv`,
      toCsv(
        [
          "Sheet",
          "Location",
          "Part",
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
      description={[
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
      ].join(" · ")}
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
          <Button variant="outline" onClick={() => window.print()}>
            <PrinterIcon />
            Print
          </Button>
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
      <PrintStyles page={REPORT_PAGE} />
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
              Stock moved on {qty(moved)} {moved === 1 ? "line" : "lines"} since the list was
              frozen. Posting sets stock to the count from the stock there now, so a count taken
              before the movement would undo it: recount those lines, and confirm them when you
              post.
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
              columns={lineColumns(stocktake.status === "posted", showCosts, showRefs)}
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
                  columns={lineColumns(stocktake.status === "posted", showCosts, showRefs)}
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
            <CountsTable counts={counts} canDelete={counting && canCall("deleteStocktakeCount")} />
          )}
        </QueryView>
      </Section>
      <PostDialog stocktake={stocktake} open={dialog === "post"} onClose={() => setDialog(null)} />
      <CancelDialog
        stocktake={stocktake}
        open={dialog === "cancel"}
        onClose={() => setDialog(null)}
      />
      <ImportDialog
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
  const [confirmMoved, setConfirmMoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const uncounted = stocktake.lineCount - stocktake.countedLines;
  // Lines that will post and whose stock moved since the freeze.
  const moved = stocktake.lines.filter(
    (l) => (l.countedQty !== null || zeroUncounted) && lineFilters.moved(l),
  );
  const zeroed = stocktake.lines.filter((l) => l.countedQty === null && l.currentQty !== 0);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const exit = await post({
      payload: {
        id: stocktake.id,
        ...(zeroUncounted ? { zeroUncounted: true } : {}),
        ...(moved.length > 0 && confirmMoved ? { confirmMoved: true } : {}),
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
      <DialogContent className="sm:max-w-[480px]">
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
          {moved.length > 0 && (
            <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5">
              <p>
                Stock moved since the list was frozen on {qty(moved.length)}{" "}
                {moved.length === 1 ? "line" : "lines"}:{" "}
                {moved
                  .slice(0, 5)
                  .map((l) => `${l.partNo} at ${l.locationCode}`)
                  .join(", ")}
                {moved.length > 5 ? ", …" : ""}.
              </p>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="confirm-moved"
                  checked={confirmMoved}
                  onCheckedChange={(next) => setConfirmMoved(next === true)}
                />
                <Label htmlFor="confirm-moved" className="leading-snug font-normal">
                  {moved.length === 1 ? "This line was" : "These lines were"} counted after the
                  stock moved (recounted), so{" "}
                  {moved.length === 1 ? "its count is" : "their counts are"} the stock there now
                </Label>
              </div>
            </div>
          )}
          <FormAlert message={error} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep counting
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={saving || (moved.length > 0 && !confirmMoved)}
          >
            <CheckCheckIcon />
            Post {qty(stocktake.varianceLines + (zeroUncounted ? zeroed.length : 0))} adjustments
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

function ImportDialog({
  stocktake,
  open,
  onClose,
}: {
  readonly stocktake: StocktakeDetail;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const importCounts = useAtomSet(importCountsAtom, { mode: "promiseExit" });
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rejected, setRejected] = useState<ReadonlyArray<string>>([]);
  const [importing, setImporting] = useState(false);
  const rows = parseCountRows(input);

  const submit = async () => {
    // Counts add up, so the same rows must never go in twice.
    if (importing) return;
    setError(null);
    setRejected([]);
    setImporting(true);
    const exit = await importCounts({
      payload: { stocktakeId: stocktake.id, rows },
      reactivityKeys: [stocktakeKey],
    });
    setImporting(false);
    if (Exit.isFailure(exit)) {
      setError(mutationErrorMessage(exit.cause));
      return;
    }
    toast.success(`${qty(exit.value.recorded)} counts imported`);
    if (exit.value.rejected.length === 0) {
      setInput("");
      onClose();
    } else {
      // The others are counted: only these are left to correct and import again.
      setInput(
        exit.value.rejected
          .flatMap((r) => rows[r.row - 1] ?? [])
          .map((r) => [r.code, r.quantity, ...(r.locationCode ? [r.locationCode] : [])].join(","))
          .join("\n"),
      );
      setRejected(exit.value.rejected.map((r) => `Row ${r.row} (${r.code}): ${r.message}`));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[560px]" dirty={input.trim() !== ""}>
        <DialogHeader>
          <DialogTitle>Import counts</DialogTitle>
          <DialogDescription>
            Paste counts from a scanner file or spreadsheet, one per row: part or pallet number,
            quantity, and optionally the location. Each row adds to its line's count.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="import-counts">Counts</Label>
          <Textarea
            id="import-counts"
            rows={8}
            className="font-mono text-sm"
            placeholder={"ZZ-PART-1,120\nP1234,40,WHSE"}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">{qty(rows.length)} rows read.</p>
            <Label className="text-sm font-normal">
              <span className="text-muted-foreground">Or load a file:</span>
              <input
                type="file"
                accept=".csv,.txt,.tsv,text/csv,text/plain"
                aria-label="Count file"
                className="file:border-input file:bg-background max-w-56 text-sm file:mr-2 file:rounded-md file:border file:px-2 file:py-1"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) setInput(await file.text());
                }}
              />
            </Label>
          </div>
        </div>
        {rejected.length > 0 && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2.5 text-sm"
          >
            <p className="font-medium">
              These rows were not imported. Correct them and import again; the rest are counted.
            </p>
            <ul className="mt-1 list-disc pl-5">
              {rejected.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
        <FormAlert message={error} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => void submit()} disabled={rows.length === 0 || importing}>
            <UploadIcon />
            {importing ? "Importing…" : `Import ${qty(rows.length)} counts`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
