import {
  type CalcResult,
  inchesText,
  intText,
  isFreeTooling,
  type OrderSheet,
  oneTimePrintedLabel,
  otherUnitPrice,
  perPalletOfResult,
  priceBreaks,
  quoteFreight,
  unitPriceText,
} from "@rl-one/domain/quoting";
import type { ReactNode } from "react";
import { addDays, formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { freightWords } from "../freight-text";
import { PalletChargeText } from "./pallet-price";
import { boardPriceLines, listed } from "./panel-lines";
import { CutLine } from "./result-panels";

/**
 * The facts under the prices: the blank, the sheet to order, the board's price, the pallet,
 * what is billed once and the terms. Read from the live calculation; a line with nothing to
 * say is left out.
 */

/** A line of the engine's summary; its label as text, or a pattern. */
const line = (result: CalcResult, label: RegExp) =>
  result.summary.find((s) => label.test(s.label))?.value ?? null;

type Column = CalcResult["columns"][number];

/** What each quantity has of something, those with the same said once: "250, 500: $90.00". */
const byQuantity = (result: CalcResult, of: (c: Column) => string | null) => {
  const said = new Map<string, Array<string>>();
  for (const c of result.columns) {
    const text = c.qty > 0 ? of(c) : null;
    if (text !== null) said.set(text, [...(said.get(text) ?? []), intText(c.qty)]);
  }
  return [...said].map(([text, quantities]) => ({
    text,
    at: quantities.join(", "),
  }));
};

/** "$1.600 each at 250, $0.040 at 10,000"; null with no freight on the quote. */
export const freightText = (result: CalcResult): string | null => {
  const each = byQuantity(result, ({ values: { freightPc } }) =>
    typeof freightPc === "number" && freightPc > 0 ? unitPriceText(freightPc) : null,
  );
  const [first] = each;
  const last = each.at(-1);
  if (first === undefined || last === undefined) return null;
  return first === last
    ? `${first.text} each`
    : `${first.text} each at ${first.at}, ${last.text} at ${last.at}`;
};

/** "42 × 72.75 in, 18 up". */
const sheet = (s: OrderSheet) =>
  `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)} in, ${
    Number.isInteger(s.up) ? s.up : formatNumber(s.up)
  } up`;

/** The blank, with its area; each piece's for a laminated box. */
const blankFacts = (result: CalcResult): ReadonlyArray<readonly [string, string]> => {
  const pieces = result.summary.filter((s) => / piece blank$/.test(s.label));
  // "13.3125 × 46.25 in · 4.263 sq ft · $90.00 · …": its board price is a cost.
  if (pieces.length > 0)
    return pieces.map((s) => [s.label, s.value.split(" · ").slice(0, 2).join(", ")] as const);
  const blank = line(result, /^Blank\b/) ?? line(result, /^Size \(/) ?? line(result, /^Sheet$/);
  if (blank === null || blank === "—") return [];
  const sqft = line(result, /^Sq ft (\/|per)/);
  const label =
    line(result, /^Blank\b/) !== null
      ? "Blank"
      : line(result, /^Size \(/) !== null
        ? "Size"
        : "Sheet";
  return [[label, sqft ? `${blank}, ${sqft} sq ft` : blank]];
};

export function QuoteFacts({
  result,
  overrides,
  showPrices,
  showCosts,
  quoteDate,
  validDays,
  palletPrice = null,
  palletSize = "",
  priceLists = [],
  onCompareBoard,
  onEditShipping,
  onEditTerms,
}: {
  readonly result: CalcResult;
  /** The prices typed over the calculated ones, by quantity. */
  readonly overrides: Readonly<Record<string, number>>;
  readonly showPrices: boolean;
  readonly showCosts: boolean;
  readonly quoteDate: string;
  readonly validDays: number;
  /** What each pallet costs the customer; null for no pallet charge, which says nothing. */
  readonly palletPrice?: number | null | undefined;
  /** The pallet the price is for ("40 × 48"); blank says nothing. */
  readonly palletSize?: string | undefined;
  /** The price books' names, as the engine says them. */
  readonly priceLists?: ReadonlyArray<string> | undefined;
  /** Opens every supplier's prices, where there are any to see. */
  readonly onCompareBoard?: (() => void) | undefined;
  readonly onEditShipping?: (() => void) | undefined;
  readonly onEditTerms: () => void;
}) {
  const first = result.columns.find((c) => c.key !== "small") ?? result.columns[0];
  const sheets = first?.orderSheets ?? [];
  const board = showPrices && showCosts ? line(result, /MSF$/) : null;
  const boards = board === null ? [] : boardPriceLines(result.columns, priceLists);
  const pallet = result.pallet;
  const typedPerPallet = pallet ? null : perPalletOfResult(result);
  // One-time charges are prices: staff without `prices.view` don't see them.
  const once = showPrices ? result.oneTime : [];
  const freights = showPrices ? quoteFreight(result) : [];
  // The same at every quantity: the quantities need no naming.
  const sameFreight =
    freights.length > 1 &&
    freights.length === result.columns.filter((c) => c.qty > 0).length &&
    freights.every((f) => f.total === freights[0]?.total);
  // The die cutter's own line on a die cut quote, every machine's on a box.
  const fits = line(result, /^Fits the machines?$/);
  const other = result.otherPrice;
  return (
    <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2.5 gap-y-1 text-[13px] leading-5 compact:gap-y-0.5">
      {blankFacts(result).map(([label, value]) => (
        <Fact key={label} label={label}>
          {value}
        </Fact>
      ))}
      {sheets.length === 1 && sheets[0] && <Fact label="Sheet to order">{sheet(sheets[0])}</Fact>}
      {sheets.length > 1 && (
        <Fact label="Sheets to order">
          {sheets.map((s) => (
            <span key={s.key} className="block">
              {s.label}: {sheet(s)}
            </span>
          ))}
        </Fact>
      )}
      {fits && (
        <Fact label="Machine limits">
          {/^Not checked/.test(fits) ? (
            <CutLine key={fits} text={fits} className="text-warning-ink" />
          ) : (
            <span className={/^Yes/.test(fits) ? undefined : "text-warning-ink"}>{fits}</span>
          )}
        </Fact>
      )}
      {board &&
        (boards.flatMap((b) => b.prices).length < 2 ? (
          <Fact label="Board price" action="Compare" onAction={onCompareBoard}>
            {board.replace(" · ", " per MSF, ")}
          </Fact>
        ) : (
          // Said once for the quantities that share it, a line for each price list. Each quantity's
          // tier is on its price, and behind Compare.
          <Fact label="Board $/MSF" action="Compare" onAction={onCompareBoard} actionFirst>
            {boards.map(({ list, prices }) => (
              <span key={list} className="block">
                {list !== "" && `${list}: `}
                {prices.map((p, i) => (
                  <span key={`${p.perMsf} ${p.smallSheet}`} title={p.from || undefined}>
                    {i > 0 && ", "}
                    {formatMoney(p.perMsf)}
                    {p.smallSheet > 0 && ` (with ${formatMoney(p.smallSheet)} for a small sheet)`}{" "}
                    at {listed(p.quantities.map(intText))}
                  </span>
                ))}
              </span>
            ))}
          </Fact>
        ))}
      {pallet && (
        <Fact label="Pallet" action="Edit pallet and freight" onAction={onEditShipping}>
          {pallet.perPallet > 0
            ? `${intText(pallet.perPallet)} per pallet, ${inchesText(pallet.load.pallet.w)} × ${inchesText(pallet.load.pallet.l)} in`
            : "—"}
        </Fact>
      )}
      {typedPerPallet !== null && (
        <Fact label="Pallet" action="Edit pieces per pallet" onAction={onEditShipping}>
          {intText(typedPerPallet)} per pallet
        </Fact>
      )}
      {freights.length > 0 && (
        <Fact label="Freight" action="Edit freight" onAction={onEditShipping}>
          {sameFreight
            ? `${formatMoney(freights[0]?.total ?? 0)} an order`
            : freightWords(freights, formatMoney)}
          <span className="text-muted-foreground">
            {sameFreight ? "" : ", charged with the order"}, not in the prices above
          </span>
        </Fact>
      )}
      {showPrices && palletPrice !== null && (
        <Fact label="Pallet charge">
          {palletSize.trim() !== "" && palletPrice > 0 && (
            <span className="text-muted-foreground">{palletSize.trim()} pallet · </span>
          )}
          <PalletChargeText result={result} price={palletPrice} />
        </Fact>
      )}
      {showPrices && other && (
        <Fact label={other.label}>
          {/* From the price it goes out at, typed or rounded, as on the customer's copy. */}
          {priceBreaks(result, overrides).flatMap((b) => {
            const price = otherUnitPrice(other, b.quantity, b.unitPrice);
            return price === null || !(b.quantity > 0)
              ? []
              : [
                  <span key={b.seq} className="block">
                    {intText(b.quantity)}: {unitPriceText(price)} each
                  </span>,
                ];
          })}
        </Fact>
      )}
      {once.length > 0 && (
        <Fact label="Billed once">
          {once.map((c) => (
            <span key={c.key} className="block">
              {oneTimePrintedLabel(c)}{" "}
              {isFreeTooling(c.status)
                ? "no charge"
                : c.toConfirm
                  ? "to be confirmed"
                  : formatMoney(c.amount)}
            </span>
          ))}
          {once.filter((c) => !c.toConfirm && !isFreeTooling(c.status)).length > 1 && (
            <span className="block font-medium">
              Total {formatMoney(once.reduce((a, c) => a + c.amount, 0))}
            </span>
          )}
        </Fact>
      )}
      <Fact label="Terms" action="Edit terms" onAction={onEditTerms}>
        Valid {validDays} days, until {formatDate(addDays(quoteDate, validDays))}
      </Fact>
    </dl>
  );
}

function Fact({
  label,
  action,
  onAction,
  actionFirst = false,
  children,
}: {
  readonly label: string;
  /** Its button's accessible name; the button says only its first word. */
  readonly action?: string | undefined;
  readonly onAction?: (() => void) | undefined;
  /** The button at the end of the first line, where several lines would put it on one of its own. */
  readonly actionFirst?: boolean;
  readonly children: ReactNode;
}) {
  const button = action && onAction && (
    <button
      type="button"
      aria-label={action}
      onClick={onAction}
      className={cn("text-info-ink ml-2 font-medium hover:underline", actionFirst && "float-right")}
    >
      {action.split(" ")[0]}
    </button>
  );
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words tabular-nums">
        {actionFirst && button}
        {children}
        {!actionFirst && button}
      </dd>
    </>
  );
}
