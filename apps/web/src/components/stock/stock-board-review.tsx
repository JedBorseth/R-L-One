import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardSupplierOption,
  bandPrice,
  boardLineValue,
  boardMsf,
  HOME_PRICE_CURRENCY,
  type PriceCurrency,
  type StockBoardLine,
  type StockBoardOrderReview,
  type StockBoardOrderReviewLine,
  type StockBoardOrderReviewPo,
  stockBoardSheetsForMsf,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { InfoIcon, Loader2Icon, TrendingDownIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import { Refusal } from "@/components/refusal";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { fillsBox } from "@/lib/fills-box";
import { formatDate, formatMoneyIn, formatNumber } from "@/lib/format";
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

/** MSF as typed in an MSF box: to 3 places, blank for no sheets. */
const msfInputText = (sheets: number | undefined, sheetFt2: number) =>
  sheets !== undefined && sheets > 0
    ? String(Math.round(boardMsf(sheets, sheetFt2) * 1000) / 1000)
    : "";

/**
 * A stock sheet quantity typed as MSF (thousand square feet) beside its sheets box: the sheets
 * follow as it is typed, rounded up to whole sheets (or bundles, with `orderMultiple`), and
 * once it is left it shows the MSF of those sheets.
 */
export function MsfInput({
  id,
  sheets,
  sheetFt2,
  orderMultiple,
  onSheets,
  label,
  className,
}: {
  readonly id?: string;
  readonly sheets: number | undefined;
  readonly sheetFt2: number;
  readonly orderMultiple: number | null;
  readonly onSheets: (sheets: number | undefined) => void;
  /** Its accessible name, "MSF of …". */
  readonly label: string;
  readonly className?: string;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      className={cn("tabular", className)}
      aria-label={label}
      value={typing ?? msfInputText(sheets, sheetFt2)}
      onChange={(e) => {
        const text = e.target.value;
        setTyping(text);
        const msf = Number(text);
        onSheets(
          text.trim() === "" || !(msf > 0)
            ? undefined
            : stockBoardSheetsForMsf(msf, sheetFt2, orderMultiple),
        );
      }}
      onBlur={() => setTyping(null)}
    />
  );
}

/**
 * What a quantity of a stock sheet costs: the price per MSF and per sheet, and the line total;
 * "No price on file" when there is no price to go by.
 */
export function StockSheetPrice({
  sheets,
  sheetFt2,
  pricePerMsf,
  currency = HOME_PRICE_CURRENCY,
  priceBook,
  lastPaid,
}: {
  readonly sheets: number;
  readonly sheetFt2: number;
  readonly pricePerMsf: number | null;
  /** The supplier's currency, which its price is in. */
  readonly currency?: PriceCurrency | undefined;
  /** The price book the price came from, when not the supplier's own prices. */
  readonly priceBook?: string | undefined;
  /** The last price paid the supplier, when that is what the price is. */
  readonly lastPaid?: BoardSupplierOption["lastPaid"];
}) {
  if (pricePerMsf === null) {
    return (
      <span className="text-critical-ink text-sm font-medium" data-testid="sheet-price">
        No price on file
      </span>
    );
  }
  return (
    <span className="grid gap-0.5 text-sm tabular" data-testid="sheet-price">
      <span className="text-muted-foreground text-xs">
        {formatMoneyIn(pricePerMsf, currency)} / MSF ·{" "}
        {formatMoneyIn((pricePerMsf * sheetFt2) / 1000, currency)} / sheet
      </span>
      <span className="font-semibold">
        {sheets > 0 ? formatMoneyIn(boardLineValue(sheets, sheetFt2, pricePerMsf), currency) : "—"}
      </span>
      {priceBook && (
        <span className="text-muted-foreground text-xs">From price book {priceBook}</span>
      )}
      {lastPaid && (
        <span className="text-info-ink text-xs">
          Last price paid, PO{" "}
          <PurchaseOrderLink poNo={lastPaid.poNo}>{lastPaid.poNo}</PurchaseOrderLink>
        </span>
      )}
    </span>
  );
}

/** A size's standard order, its MSF and price at its supplier; null when none is set. */
export function standardOrderOf(line: StockBoardLine): {
  readonly sheets: number;
  readonly msf: number;
  readonly supplierCode: string | null;
  readonly supplierName: string | null;
  readonly option: BoardSupplierOption | undefined;
  readonly pricePerMsf: number | null;
} | null {
  if (line.standardOrderSheets === null) return null;
  const sheets = line.standardOrderSheets;
  const supplierCode = line.standardOrderSupplierCode ?? line.supplierCode;
  const option = line.suppliers.find((s) => s.supplierCode === supplierCode);
  return {
    sheets,
    msf: boardMsf(sheets, line.sheetFt2),
    supplierCode,
    supplierName: option?.supplierName ?? supplierCode,
    option,
    pricePerMsf: option
      ? (bandPrice(option.bands, sheets * line.sheetFt2) ?? option.lastPaid?.pricePerMsf ?? null)
      : null,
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
  const { buying } = useCadRates();
  const u = line.usage;
  const currency =
    line.suppliers.find((s) => s.supplierCode === review?.supplierCode) ?? HOME_PRICE_CURRENCY;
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
            line.lastPricePerMsf === null
              ? "—"
              : `${formatMoneyIn(
                  line.lastPricePerMsf,
                  buying({
                    currencyCode: line.lastCurrencyCode ?? undefined,
                    exchangeRate: line.lastExchangeRate,
                  }),
                )} / MSF`,
          ],
          [
            "Price tier",
            review?.tier
              ? `${review.tier.index} of ${review.tier.count}${
                  review.tier.pricePerMsf === null
                    ? ""
                    : ` · ${formatMoneyIn(review.tier.pricePerMsf, currency)} / MSF`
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
            const warn = !note.includes("last price paid") && /past|under|no price/i.test(note);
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
            {po.value === null ? "" : `, ${formatMoneyIn(po.value, po)}`}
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
/** The standard order's supplier select: the size's usual supplier. */
const USUAL = "usual";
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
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
  const [standardSheets, setStandardSheets] = useState<number | undefined>(
    line.standardOrderSheets ?? undefined,
  );
  const [standardSupplier, setStandardSupplier] = useState(line.standardOrderSupplierCode ?? USUAL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suggested = line.suggestedMinStock !== null && line.suggestedReorderLevel !== null;
  const showMoney = useAccess().can("costs.view");
  const standardCode = standardSupplier === USUAL ? line.supplierCode : standardSupplier;
  const standardOption = line.suppliers.find((s) => s.supplierCode === standardCode);
  const usual = line.suppliers.find((s) => s.supplierCode === line.supplierCode);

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
    if (
      standardSheets !== undefined &&
      (!Number.isInteger(standardSheets) || !(standardSheets > 0))
    ) {
      return setError(
        "Enter the standard order as a whole number of sheets, or leave it blank for none.",
      );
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
        standardOrderSheets: standardSheets ?? null,
        standardOrderSupplierCode: standardSupplier === USUAL ? null : standardSupplier,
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
              {...fillsBox}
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
        <fieldset className="grid gap-3 border-t pt-4" aria-label="Standard order">
          <legend className="text-sm font-medium">Standard order</legend>
          <p className="text-muted-foreground -mt-1 text-sm">
            What is usually ordered of this size. Re-ordering it starts from this; blank for none.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor={`${id}-std-sheets`}>Sheets</FieldLabel>
              <Input
                id={`${id}-std-sheets`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="tabular"
                placeholder="None"
                value={standardSheets ?? ""}
                onChange={(e) =>
                  setStandardSheets(e.target.value === "" ? undefined : e.target.valueAsNumber)
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-std-msf`}>MSF</FieldLabel>
              <MsfInput
                id={`${id}-std-msf`}
                sheets={standardSheets}
                sheetFt2={line.sheetFt2}
                orderMultiple={line.orderMultiple}
                onSheets={setStandardSheets}
                label="Standard order MSF"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-std-supplier`}>Supplier</FieldLabel>
              <Select value={standardSupplier} onValueChange={setStandardSupplier}>
                <SelectTrigger id={`${id}-std-supplier`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={USUAL}>
                    Usual{usual ? ` (${usual.supplierName})` : ""}
                  </SelectItem>
                  {line.suppliers.map((s) => (
                    <SelectItem key={s.supplierCode} value={s.supplierCode}>
                      {s.supplierName}
                    </SelectItem>
                  ))}
                  {standardSupplier !== USUAL &&
                    !line.suppliers.some((s) => s.supplierCode === standardSupplier) && (
                      <SelectItem value={standardSupplier}>{standardSupplier}</SelectItem>
                    )}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {showMoney && standardSheets !== undefined && standardSheets > 0 && (
            <div className="bg-muted/50 rounded-lg px-3 py-2" data-testid="standard-order-price">
              <StockSheetPrice
                sheets={standardSheets}
                sheetFt2={line.sheetFt2}
                pricePerMsf={
                  standardOption
                    ? bandPrice(standardOption.bands, standardSheets * line.sheetFt2)
                    : null
                }
                currency={standardOption}
                priceBook={standardOption?.priceBook}
              />
            </div>
          )}
        </fieldset>
        <Refusal message={error} plain />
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
  // The review's price, which the line takes unless one is typed: the order's break when the
  // supplier's breaks count the whole order, and the price book's when it has no bands.
  const orderPrice = line ? line.pricePerMsf : null;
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
        {line.pricePerMsf === null
          ? ""
          : ` at ${formatMoneyIn(line.pricePerMsf, po ?? HOME_PRICE_CURRENCY)} / MSF`}
        {line.tier ? ` · price tier ${line.tier.index} of ${line.tier.count}` : ""}
        {po ? ` · ${formatNumber(po.msf)} MSF on the PO in all` : ""}
      </p>
      {size && <StockBoardSizeSummary line={size} review={line} showMoney={showMoney} />}
      <StockBoardLineReview review={line} label={label} sheets={sheets} onSheets={onSheets} />
      {po && po.notes.length > 0 && <StockBoardPoReview orders={[po]} />}
    </section>
  );
}
