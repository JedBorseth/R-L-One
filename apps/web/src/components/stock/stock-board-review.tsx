import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  StockBoardLine,
  StockBoardOrderReview,
  StockBoardOrderReviewLine,
  StockBoardOrderReviewPo,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { InfoIcon, Loader2Icon, TrendingDownIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { purchasingKey } from "@/rpc/purchasing";
import {
  setStockBoardSettingsAtom,
  stockBoardAtom,
  stockBoardReviewAtom,
  stockKey,
} from "@/rpc/stock";

/**
 * Re-ordering stock sheets: the server's review of what is being ordered (MSF, the price break
 * it lands in and the next one, weeks of cover, the suggestion from usage, the supplier's
 * minimum), shown on Board stock's Re-order panel and on a board PO's line form, and each
 * size's re-order settings.
 */

export type StockBoardReviewPayload = Parameters<typeof stockBoardReviewAtom>[0];

/** Waits `ms` after the last change before passing a value on, so typing doesn't refetch. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The review of `payload`, worked out on the server once typing settles. Keeps showing the last
 * review while the next loads; `stale` says one is on its way.
 */
export function useStockBoardReview(payload: StockBoardReviewPayload): {
  readonly review: StockBoardOrderReview | null;
  readonly stale: boolean;
} {
  const key = JSON.stringify(payload);
  const settledKey = useDebounced(key, 250);
  const settled = useMemo(() => JSON.parse(settledKey) as StockBoardReviewPayload, [settledKey]);
  const result = useAtomValue(stockBoardReviewAtom(settled));
  const last = useRef<StockBoardOrderReview | null>(null);
  if (AsyncResult.isSuccess(result)) last.current = result.value;
  return {
    review: last.current,
    stale: key !== settledKey || !AsyncResult.isSuccess(result) || result.waiting,
  };
}

const weeks = (w: number | null) =>
  w === null ? "—" : `${formatNumber(w)} ${w === 1 ? "week" : "weeks"}`;

/** What a purchaser checks before ordering a size: stock, usage, cover and last order. */
export function StockBoardSizeSummary({
  line,
  review,
  showMoney,
}: {
  readonly line: StockBoardLine;
  readonly review: StockBoardOrderReviewLine | undefined;
  readonly showMoney: boolean;
}) {
  const u = line.usage;
  const items: Array<[string, string]> = [
    ["On hand", formatNumber(line.onHand)],
    ["Held for jobs", formatNumber(line.allocated)],
    ["On order", formatNumber(line.onOrder)],
    [
      "Use / week",
      `${formatNumber(u.weeklySheets)} sheets (${formatNumber(u.sheetsPerWeek4)} · ${formatNumber(u.sheetsPerWeek13)} · ${formatNumber(u.sheetsPerWeek52)} over 4 · 13 · 52 wk)`,
    ],
    ["Weeks of cover", weeks(u.weeksOfCover)],
    [
      "Lead time",
      `${formatNumber(line.leadDays)} days · order ${formatNumber(review?.coverWeeks ?? line.coverWeeks)} wk, at most ${formatNumber(review?.maxCoverWeeks ?? line.maxCoverWeeks)}`,
    ],
    ...(showMoney
      ? ([
          [
            "Last price",
            line.lastPricePerMsf === null ? "—" : `${formatMoney(line.lastPricePerMsf)} / MSF`,
          ],
          [
            "Price tier",
            review?.tier
              ? `${review.tier.index} of ${review.tier.count}${
                  review.tier.pricePerMsf === null
                    ? ""
                    : ` · ${formatMoney(review.tier.pricePerMsf)} / MSF`
                }`
              : review
                ? "No price breaks"
                : "—",
          ],
        ] as Array<[string, string]>)
      : []),
    ["Last ordered", line.lastOrderedOn ? formatDate(line.lastOrderedOn) : "Never"],
  ];
  return (
    <dl
      className="text-muted-foreground grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3 lg:grid-cols-5"
      aria-label={`Summary of ${line.grade}`}
    >
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt>{label}</dt>
          <dd className="text-foreground tabular">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const optionLabel: Record<StockBoardOrderReviewLine["options"][number]["kind"], string> = {
  suggested: "Use suggested",
  next_break: "Order to next break",
  reorder_level: "Use re-order level",
};

/**
 * A size's review: the quantities side by side (suggested from usage, the next price break,
 * back to the re-order level), each one click away, and what the purchaser should know.
 */
export function StockBoardLineReview({
  review,
  label,
  sheets,
  onSheets,
}: {
  readonly review: StockBoardOrderReviewLine | undefined;
  readonly label: string;
  readonly sheets: number | undefined;
  readonly onSheets: (sheets: number) => void;
}) {
  if (!review) return null;
  return (
    <div className="grid gap-2">
      {review.options.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={`Quantities for ${label}`}>
          {review.options.map((o) => (
            <li key={o.kind} className="flex items-center gap-2 text-xs">
              <Button
                type="button"
                variant={o.kind === "next_break" ? "secondary" : "outline"}
                size="sm"
                className="h-7"
                disabled={sheets === o.sheets}
                onClick={() => onSheets(o.sheets)}
                aria-label={`${optionLabel[o.kind]} for ${label}: ${o.sheets} sheets`}
              >
                {o.kind === "next_break" && <TrendingDownIcon />}
                {optionLabel[o.kind]}
              </Button>
              <span className={cn("tabular", o.overMax && "text-warning-ink")}>
                {o.text}
                {o.overMax && " · past the maximum"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {review.notes.length > 0 && (
        <ul className="grid gap-1 text-xs" aria-label={`Notes on ${label}`}>
          {review.notes.map((note) => {
            const warn = /past|under|no price/i.test(note);
            return (
              <li
                key={note}
                className={cn(
                  "flex items-start gap-1.5",
                  warn ? "text-warning-ink" : "text-muted-foreground",
                )}
              >
                {warn ? (
                  <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
                ) : (
                  <InfoIcon className="mt-px size-3.5 shrink-0" />
                )}
                <span>{note}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Each supplier's PO: total MSF and value, and where it stands against the minimum. */
export function StockBoardPoReview({
  orders,
}: {
  readonly orders: ReadonlyArray<StockBoardOrderReviewPo>;
}) {
  return (
    <ul className="grid gap-1.5 text-sm tabular" aria-label="Board POs">
      {orders.map((po) => (
        <li key={po.supplierCode} className="grid gap-0.5">
          <span>
            <span className="font-medium">{po.supplierName}</span>: {po.lines}{" "}
            {po.lines === 1 ? "line" : "lines"}, {formatNumber(po.msf)} MSF in all
            {po.value === null ? "" : `, ${formatMoney(po.value)}`}
          </span>
          {po.notes.map((note) => (
            <span
              key={note}
              className={cn(
                "flex items-start gap-1.5 text-xs",
                po.shortOfMinimumMsf > 0 && note.includes("minimum")
                  ? "text-warning-ink"
                  : "text-muted-foreground",
              )}
            >
              {po.shortOfMinimumMsf > 0 && note.includes("minimum") ? (
                <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
              ) : (
                <InfoIcon className="mt-px size-3.5 shrink-0" />
              )}
              {note}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

const NUMBER = /^\s*\d+(\.\d+)?\s*$/;
const blankOr = (v: string) => (v.trim() === "" ? null : Number(v));

/**
 * A stock sheet size's re-order settings: minimum and re-order level (with the levels its usage
 * suggests), the weeks of cover to order and the most to hold, and sheets per bundle.
 */
export function StockBoardSettingsDialog({
  line,
  onOpenChange,
}: {
  readonly line: StockBoardLine | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {line && <SettingsForm line={line} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({
  line,
  onDone,
}: {
  readonly line: StockBoardLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const save = useAtomSet(setStockBoardSettingsAtom, { mode: "promiseExit" });
  const [min, setMin] = useState(String(line.minStock));
  const [reorder, setReorder] = useState(String(line.reorderLevel));
  const [cover, setCover] = useState(line.ownCoverWeeks === null ? "" : String(line.ownCoverWeeks));
  const [max, setMax] = useState(
    line.ownMaxCoverWeeks === null ? "" : String(line.ownMaxCoverWeeks),
  );
  const [multiple, setMultiple] = useState(
    line.orderMultiple === null ? "" : String(line.orderMultiple),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suggested = line.suggestedMinStock !== null && line.suggestedReorderLevel !== null;

  const submit = async () => {
    setError(null);
    for (const [label, value, optional] of [
      ["minimum", min, false],
      ["re-order level", reorder, false],
      ["weeks to order", cover, true],
      ["most weeks of cover", max, true],
      ["sheets per bundle", multiple, true],
    ] as const) {
      if (!(optional && value.trim() === "") && !NUMBER.test(value)) {
        return setError(`Enter the ${label} as a number${optional ? ", or leave it blank" : ""}.`);
      }
    }
    const bundle = blankOr(multiple);
    if (bundle !== null && (!Number.isInteger(bundle) || bundle < 1)) {
      return setError("Enter the sheets per bundle as a whole number.");
    }
    setBusy(true);
    const exit = await save({
      payload: {
        partId: line.partId,
        minStock: Number(min),
        reorderLevel: Number(reorder),
        coverWeeks: blankOr(cover),
        maxCoverWeeks: blankOr(max),
        orderMultiple: bundle,
      },
      reactivityKeys: [stockKey, purchasingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Re-order settings for ${line.grade} saved`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Re-order settings</DialogTitle>
        <DialogDescription>
          {line.grade} · {line.partNo}. Uses {formatNumber(line.usage.weeklySheets)} sheets a week
          over the last 13 weeks.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-min`}>Minimum (sheets)</FieldLabel>
            <Input
              id={`${id}-min`}
              inputMode="numeric"
              value={min}
              onChange={(e) => setMin(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-reorder`}>Re-order level (sheets)</FieldLabel>
            <Input
              id={`${id}-reorder`}
              inputMode="numeric"
              value={reorder}
              onChange={(e) => setReorder(e.target.value)}
            />
          </Field>
        </div>
        {suggested ? (
          <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm">
            <span>
              From usage: minimum {formatNumber(line.suggestedMinStock!)}, re-order level{" "}
              {formatNumber(line.suggestedReorderLevel!)}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setMin(String(line.suggestedMinStock));
                setReorder(String(line.suggestedReorderLevel));
              }}
            >
              Use these
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            No board of this size issued in the last 52 weeks, so there is no usage to suggest
            levels from.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor={`${id}-cover`}>Weeks to order</FieldLabel>
            <Input
              id={`${id}-cover`}
              inputMode="decimal"
              placeholder={formatNumber(line.coverWeeks)}
              value={cover}
              onChange={(e) => setCover(e.target.value)}
            />
            <FieldDescription>On top of the lead time; blank for the supplier's.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-max`}>Most weeks of cover</FieldLabel>
            <Input
              id={`${id}-max`}
              inputMode="decimal"
              placeholder={formatNumber(line.maxCoverWeeks)}
              value={max}
              onChange={(e) => setMax(e.target.value)}
            />
            <FieldDescription>An order past it is flagged.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-bundle`}>Sheets per bundle</FieldLabel>
            <Input
              id={`${id}-bundle`}
              inputMode="numeric"
              placeholder="None"
              value={multiple}
              onChange={(e) => setMultiple(e.target.value)}
            />
            <FieldDescription>Suggestions round up to it.</FieldDescription>
          </Field>
        </div>
        {error && (
          <p role="alert" className="text-critical-ink text-sm">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * A stock sheet line being added to a board PO by hand: the same review as Board stock's
 * Re-order panel, with the PO's other board lines counting to its total. Reports the price the
 * supplier's breaks give when they count the whole order, which the line takes unless one is
 * typed.
 */
export function StockSheetLineReview({
  partId,
  supplierCode,
  poNo,
  sheets,
  onSheets,
  onOrderPrice,
}: {
  readonly partId: number;
  readonly supplierCode: string;
  readonly poNo: number;
  readonly sheets: number;
  readonly onSheets: (sheets: number) => void;
  readonly onOrderPrice: (pricePerMsf: number | null) => void;
}) {
  const showMoney = useAccess().can("costs.view");
  const { review } = useStockBoardReview({
    lines: [{ partId, supplierCode, quantity: sheets }],
    poNo,
  });
  const sizes = AsyncResult.getOrElse(
    useAtomValue(stockBoardAtom({})),
    () => [] as ReadonlyArray<StockBoardLine>,
  );
  const size = sizes.find((l) => l.partId === partId);
  const line = review?.lines.find((l) => l.partId === partId);
  const po = review?.orders.find((o) => o.supplierCode === supplierCode);
  const orderPrice = po?.breaksPerOrder && line ? line.pricePerMsf : null;
  useEffect(() => {
    onOrderPrice(orderPrice);
    return () => onOrderPrice(null);
  }, [orderPrice, onOrderPrice]);
  if (!line) return null;
  const label = size?.grade ?? "this size";
  return (
    <section
      className="bg-muted/40 grid gap-2.5 rounded-lg p-3"
      aria-label="Stock sheet review"
      data-testid="stock-sheet-review"
    >
      <p className="text-sm tabular">
        {formatNumber(line.msf)} MSF
        {line.pricePerMsf === null ? "" : ` at ${formatMoney(line.pricePerMsf)} / MSF`}
        {line.tier ? ` · price tier ${line.tier.index} of ${line.tier.count}` : ""}
        {po ? ` · ${formatNumber(po.msf)} MSF on the PO in all` : ""}
      </p>
      {size && <StockBoardSizeSummary line={size} review={line} showMoney={showMoney} />}
      <StockBoardLineReview review={line} label={label} sheets={sheets} onSheets={onSheets} />
      {po && po.notes.length > 0 && <StockBoardPoReview orders={[po]} />}
    </section>
  );
}
