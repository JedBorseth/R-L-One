import { useAtomValue } from "@effect/atom-react";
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { InfoIcon, TrendingDownIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PurchaseOrderLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { formatDate, formatMoneyIn, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stockBoardAtom, stockBoardReviewAtom } from "@/rpc/stock";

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
