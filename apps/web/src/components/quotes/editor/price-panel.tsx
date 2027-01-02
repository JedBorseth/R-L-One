import { LIMITS, type PriceCurrency } from "@rl-one/domain";
import {
  type CalcColumn,
  type CalcResult,
  type CheaperQuantity,
  type ColumnsInput,
  changeFrom,
  type EarlierPrices,
  earlierPriceAt,
  hasNoCost,
  intText,
  priceCautions,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { HelpTip } from "@/components/help-tip";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import { formatCadIn, formatDate, formatMoney, readNumber } from "@/lib/format";
import { foreignTwin, type PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import type { ApprovedPrices } from "../approved-prices";
import { foreignBreakTotal } from "../break-total";
import { QUOTE_DENSE, Segmented } from "../fields";
import { marginText, PriceCautionList } from "../price-cautions";
import { marginTone } from "../price-table";
import { type BreakPlace, type BreakRow, breakRows, type OwnChoices } from "./breaks";

/** The quantities or brackets of the mode not in use, to go back to. */
export type RememberedColumns = Partial<Record<ColumnsInput["mode"], ReadonlyArray<number>>>;

/** Runs under this many sq ft use the small-run rules (rl-erp's `smallSqft`). */
const SMALL_RUN_SQFT = 5000;
const SMALL_RUN_DEFAULT = 20;

/**
 * "Quantities and prices" (docs/quoting.md, "Web"): a row per price break with whether it is
 * sent, its quantity, cost, margin, price and total. Margin and price are two ways to set the
 * same thing. A typed margin is the break's gross profit and goes back to the calculated
 * price; a typed price is a manual price over the calculated one, which shows under it with a
 * reset. The margin shown is always the real one, with the gross profit it was worked out from
 * under it when something else in the price (a printing add-on, rounding, a minimum) makes
 * them differ.
 *
 * Without `showCosts` there is no cost. Without `showMargins` there is no real margin: the
 * column is the gross profit the break is set at. Without `showPrices` only the quantities and
 * margins set show.
 */
export function PricePanel({
  columns,
  gpByCol,
  result,
  overrides,
  earlier = null,
  unsent,
  modes,
  unit,
  minMarginPct,
  readOnly,
  showPrices,
  showCosts,
  showMargins,
  currency,
  remembered,
  startAt,
  onColumnsChange,
  onValueChange,
  onRemove,
  onGpChange,
  restorePoint,
  onPriceChange,
  onPricesKept,
  onSentChange,
  cheaper = [],
  onAddQuantity,
  pricing,
  children,
  className,
  approved = null,
  onApprovedTaken,
}: {
  readonly columns: ColumnsInput;
  /** The margins typed for single breaks (`BaseInputs.gpByCol`). */
  readonly gpByCol: Readonly<Record<string, number>> | undefined;
  readonly result: CalcResult;
  /** Manual prices by quantity (`overrideKey`). */
  readonly overrides: Readonly<Record<string, number>>;
  /** On a requote, the version the customer has: its price shows beside each new one. */
  readonly earlier?: EarlierPrices | null;
  /** On a quote that rebuilds an item, what the item sells at: said beside each price. */
  readonly approved?: ApprovedPrices | null;
  /** Puts the item's approved prices on the breaks that have one. */
  readonly onApprovedTaken?: ((taken: ReadonlyArray<TakenPrice>) => void) | undefined;
  /** Column keys of the breaks not sent to the customer. */
  readonly unsent: ReadonlyArray<string>;
  /** The engine's `columnModes`. */
  readonly modes: ReadonlyArray<ColumnsInput["mode"]>;
  /** What a unit is called: "boxes", "pads". */
  readonly unit: string;
  readonly minMarginPct: number;
  readonly readOnly: boolean;
  readonly showPrices: boolean;
  readonly showCosts: boolean;
  readonly showMargins: boolean;
  /** What the customer pays in: another currency than Canadian adds its box beside each price. */
  readonly currency: PriceCurrency;
  /** Where the other mode's quantities are kept while this one is in use. */
  readonly remembered: MutableRefObject<RememberedColumns>;
  /** What a mode starts at when it was not used yet (`startingColumns`). */
  readonly startAt: (mode: ColumnsInput["mode"]) => ReadonlyArray<number>;
  /** The mode, the small-run column or a new quantity. */
  readonly onColumnsChange: (next: ColumnsInput) => void;
  readonly onValueChange: (place: BreakPlace, value: number, own: OwnChoices) => void;
  readonly onRemove: (place: BreakPlace) => void;
  readonly onGpChange: (column: CalcColumn, gpPct: number) => void;
  /** Remembers the quantities, margins and prices as they are now; calling it puts them back. */
  readonly restorePoint: () => () => void;
  /** A manual price, or null for the calculated one. Left out, prices can't be typed. */
  readonly onPriceChange?: ((column: CalcColumn, price: number | null) => void) | undefined;
  /** Typed prices older than the job, kept as they are. */
  readonly onPricesKept?: ((columns: ReadonlyArray<CalcColumn>) => void) | undefined;
  /** Left out, the rows have no Send tick. */
  readonly onSentChange?: ((column: CalcColumn, sent: boolean) => void) | undefined;
  /** The breaks a larger quantity beats on total cost, said under each. */
  readonly cheaper?: ReadonlyArray<CheaperQuantity>;
  /** Adds the larger quantity as a break. */
  readonly onAddQuantity?: ((qty: number) => void) | undefined;
  /** The margin for all breaks, under the rows. */
  readonly pricing?: ReactNode;
  /** The facts, warnings and suggestions under that. */
  readonly children?: ReactNode;
  readonly className?: string | undefined;
}) {
  const titleId = useId();
  const rows = breakRows(columns, gpByCol, result, overrides);
  const sqft = columns.mode === "sqft";
  const small = columns.small ?? { show: true, qty: SMALL_RUN_DEFAULT };
  const cautions = showPrices
    ? priceCautions(
        // The board's missing price is said on the row; only a price with no cost at all is said here.
        rows.flatMap((r) =>
          r.priced ? [showCosts ? r.priced : { ...r.priced, unitCost: null }] : [],
        ),
        overrides,
        earlier,
      ).filter((c) => c.kind !== "no_cost" || showMargins)
    : [];
  const stale = rows.flatMap((r) => (r.typed?.stale && r.column ? [r.column] : []));

  const switchMode = (mode: ColumnsInput["mode"]) => {
    if (mode === columns.mode) return;
    remembered.current = { ...remembered.current, [columns.mode]: columns.values };
    onColumnsChange({
      ...columns,
      mode,
      values: [...(remembered.current[mode] ?? startAt(mode))],
    });
  };
  // "+ Add" goes on to the box it made, for the quantity to be typed over.
  const body = useRef<HTMLTableSectionElement>(null);
  const [enterRow, setEnterRow] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (enterRow === null) return;
    const boxes = body.current?.querySelectorAll<HTMLInputElement>('input[data-cell="quantity"]');
    // The small run, when it shows, is the first of them.
    boxes?.[boxes.length - 1]?.focus();
    setEnterRow(null);
  }, [enterRow]);
  const add = () => {
    setEnterRow(columns.values.length);
    const last = columns.values.length ? Math.max(...columns.values) : 0;
    onColumnsChange({
      ...columns,
      values: [...columns.values, last > 0 ? last * 2 : sqft ? 5000 : 1000],
    });
  };

  // Enter and the up and down arrows go to the same field of the next row, as in a spreadsheet.
  const onKeyDown = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    const step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const cell = (e.target as HTMLElement).dataset.cell;
    if (step === 0 || cell === undefined || e.ctrlKey || e.metaKey) return;
    const all = [
      ...e.currentTarget.querySelectorAll<HTMLInputElement>(`input[data-cell="${cell}"]`),
    ];
    const next = all[all.indexOf(e.target as HTMLInputElement) + step];
    // Past the last row Enter goes on as in any form (`lib/long-form.ts`).
    if (!next && e.key === "Enter") return;
    e.preventDefault();
    next?.focus();
  };

  return (
    <section
      aria-labelledby={titleId}
      data-slot="price-panel"
      className={cn(
        "bg-card ring-border @container/prices min-w-0 overflow-x-hidden rounded-xl ring-1",
        QUOTE_DENSE,
        className,
      )}
    >
      <header className="bg-muted/70 flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
        <h2 id={titleId} className="text-[13px] font-semibold">
          Quantities and prices
        </h2>
        <HelpTip label="quantities and prices">
          <p>
            Type a margin to set a quantity's gross profit, or type its price. A typed price stays
            until you clear it or type a margin; the calculated price shows under it. When the size,
            board or quantity changes after it, the quote says it is old and offers to recalculate
            it.
          </p>
          <p>
            The margin shown is the real one. When something is added after the gross profit (a
            printing add-on, a minimum, rounding), what you set shows under it.
          </p>
          {onSentChange && (
            <p>
              Send: the quantities the customer gets. The others stay on the quote for you, for
              approval and for converting.
            </p>
          )}
          <p>
            {sqft
              ? `Each row is a total-sq-ft bracket; the ${unit} it makes are worked out.`
              : `Runs under ${intText(SMALL_RUN_SQFT)} sq ft use the small-run rules.`}
          </p>
        </HelpTip>
        <div className="ml-auto flex items-center gap-1.5">
          {modes.length > 1 && (
            <Segmented
              label="Price breaks by"
              value={columns.mode}
              disabled={readOnly}
              onChange={switchMode}
              className="bg-background/70 [&_button]:px-2 [&_button]:text-xs"
              options={[
                { value: "qty", label: "Quantity" },
                { value: "sqft", label: "Sq ft" },
              ]}
            />
          )}
          {!readOnly && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={add}
              aria-label={sqft ? "Add a sq ft bracket" : "Add a quantity"}
            >
              <PlusIcon />
              Add
            </Button>
          )}
        </div>
      </header>

      <div className="relative overflow-x-auto overflow-y-hidden">
        <table
          data-many-lines=""
          className="w-full border-separate border-spacing-0 text-[13px] tabular-nums"
        >
          <thead>
            <tr className="[&>th]:text-muted-foreground [&>th]:border-b [&>th]:px-1 [&>th]:pt-1.5 [&>th]:pb-1 [&>th]:text-right [&>th]:text-xs [&>th]:font-medium [&>th]:whitespace-nowrap [&>th:first-child]:pl-3 [&>th:last-child]:pr-2">
              {onSentChange && (
                <th scope="col" className="w-8 !text-left">
                  Send
                </th>
              )}
              <th scope="col">{sqft ? "Total sq ft" : "Quantity"}</th>
              {showPrices && showCosts && (
                <th scope="col" className={WIDE}>
                  Cost
                </th>
              )}
              <th scope="col">{showPrices && showMargins ? "Margin" : "Gross profit"}</th>
              {showPrices && <th scope="col">Price each</th>}
              {showPrices && (
                <th scope="col" className={totals(foreignTwin(currency)).column}>
                  Total
                </th>
              )}
              {!readOnly && (
                <th scope="col" className="w-6 !px-0">
                  <span className="sr-only">Remove</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={onKeyDown}>
            {rows.map((r) => (
              // Rows are positional: a quantity can repeat while it is typed.
              <Fragment key={r.place}>
                <PriceRow
                  row={r}
                  sent={!unsent.includes(r.key)}
                  only={columns.values.length <= 1 && r.place !== "small"}
                  {...{
                    unit,
                    sqft,
                    earlier,
                    approved,
                    minMarginPct,
                    readOnly,
                    showPrices,
                    showCosts,
                    showMargins,
                    currency,
                    onValueChange,
                    onRemove,
                    onGpChange,
                    restorePoint,
                    onPriceChange,
                    onSentChange,
                  }}
                />
                {showPrices && (
                  <MoreCostsLess
                    row={r}
                    cheaper={cheaper.find((c) => c.columnKey === r.key)}
                    onAdd={
                      readOnly ||
                      rows.some((x) => x.value === cheaper.find((c) => c.columnKey === r.key)?.qty)
                        ? undefined
                        : onAddQuantity
                    }
                  />
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <PriceCautionList cautions={cautions} className="rounded-none border-b text-xs">
        {!readOnly && onPriceChange && stale.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pl-6">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                for (const c of stale) onPriceChange(c, null);
              }}
            >
              <RotateCcwIcon />
              Recalculate {stale.length === 1 ? "it" : `all ${stale.length}`}
            </Button>
            {onPricesKept && (
              <Button type="button" size="xs" variant="ghost" onClick={() => onPricesKept(stale)}>
                Keep {stale.length === 1 ? "the price" : "the prices"}
              </Button>
            )}
          </div>
        )}
      </PriceCautionList>
      {showPrices && approved && (
        <ApprovedStrip
          approved={approved}
          rows={rows}
          onTake={readOnly ? undefined : onApprovedTaken}
        />
      )}
      {!showPrices && (
        <p className="text-muted-foreground border-b px-3 py-2 text-sm">
          Prices are not shown for your role.
        </p>
      )}
      {sqft && !small.show && !readOnly && (
        <div className="px-3 pt-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onColumnsChange({ ...columns, small: { ...small, show: true } })}
          >
            <PlusIcon />
            Small run (under {intText(SMALL_RUN_SQFT)} sq ft)
          </Button>
        </div>
      )}
      {pricing && (
        <fieldset
          disabled={readOnly}
          className="m-0 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-0 border-b px-3 py-1.5"
        >
          {pricing}
        </fieldset>
      )}
      {children}
    </section>
  );
}

/** An approved price to put on a break. */
export interface TakenPrice {
  readonly column: CalcColumn;
  readonly price: number;
}

/**
 * Under the prices of a quote that rebuilds an item: one button that takes the item's approved
 * prices over, while any of them is not the quote's.
 */
function ApprovedStrip({
  approved,
  rows,
  onTake,
}: {
  readonly approved: ApprovedPrices;
  readonly rows: ReadonlyArray<BreakRow>;
  readonly onTake?: ((taken: ReadonlyArray<TakenPrice>) => void) | undefined;
}) {
  const at = rows.flatMap(({ column, priced }) => {
    const price = column && priced ? approvedAt(approved, column.qty) : null;
    return column && priced && price !== null ? [{ column, price, now: priced.unitPrice }] : [];
  });
  const other = at.filter((t) => changeFrom(t.price, t.now) !== null);
  return (
    <section
      aria-label="Approved prices"
      className="bg-info-soft text-info-ink flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2 text-xs"
    >
      <p className="min-w-0 flex-1 basis-48">
        {at.length === 0
          ? `Item ${approved.item} has no approved price at these quantities.`
          : other.length === 0
            ? `These are item ${approved.item}'s approved prices.`
            : `Item ${approved.item} is approved at other prices than these.`}
        {approved.risesOn !== null &&
          ` An approved increase raises the item's prices on ${formatDate(approved.risesOn)}: the ones here are today's.`}
      </p>
      {onTake && other.length > 0 && (
        <Button type="button" size="xs" variant="outline" onClick={() => onTake(other)}>
          Use the approved prices
        </Button>
      )}
    </section>
  );
}

const approvedAt = (approved: ApprovedPrices | null, quantity: number) =>
  approved === null
    ? null
    : earlierPriceAt({ reference: approved.item, prices: approved.prices }, quantity);

const TOO_MANY = `That quantity is too big. The most is ${intText(LIMITS.quantity)}.`;

/** The most gross profit a break can have, percent (`normalizeGpByCol`). */
const MAX_GP = 95;

/** The columns a phone has no room for: it says them under the margin and the price instead. */
const WIDE = "hidden @md/prices:table-cell";
/**
 * The totals. A price in two currencies takes two boxes, which leaves no room for a column of
 * them beside the quote: they go under the price there, so nothing has to be scrolled sideways.
 */
const totals = (twin: PriceTwin | null) =>
  twin === null
    ? { column: WIDE, note: "@md/prices:hidden" }
    : { column: "hidden @xl/prices:table-cell", note: "@xl/prices:hidden" };

/** Whether two margins read the same at one decimal. */
const sameMargin = (a: number, b: number) => Math.abs(a - b) < 0.05;

/** A gross profit as typed: 30, 32.5, 33.333. */
const gpText = (v: number) => String(Math.round(v * 1000) / 1000);

/** Under a break whose total is more than a larger quantity's: which one, why, and "Add" for it. */
function MoreCostsLess({
  row,
  cheaper,
  onAdd,
}: {
  readonly row: BreakRow;
  readonly cheaper: CheaperQuantity | undefined;
  readonly onAdd?: ((qty: number) => void) | undefined;
}) {
  // A typed price may already have put it right.
  if (!cheaper || !row.priced || row.priced.total - cheaper.total < 1) return null;
  return (
    <tr>
      <td colSpan={7} className="border-b px-3 pb-1.5" data-testid="more-costs-less">
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2.5 py-1.5 text-xs">
          <span className="min-w-0 flex-1 basis-48">
            <span className="font-medium">
              {intText(row.value)} costs more in total than {intText(cheaper.qty)}:{" "}
              {formatMoney(row.priced.total)} against {formatMoney(cheaper.total)}.
            </span>{" "}
            {cheaper.why}
          </span>
          {onAdd && (
            <Button type="button" size="xs" variant="outline" onClick={() => onAdd(cheaper.qty)}>
              <PlusIcon />
              Add {intText(cheaper.qty)}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function PriceRow({
  row,
  sent,
  only,
  unit,
  sqft,
  earlier,
  approved,
  minMarginPct,
  readOnly,
  showPrices,
  showCosts,
  showMargins,
  currency,
  onValueChange,
  onRemove,
  onGpChange,
  restorePoint,
  onPriceChange,
  onSentChange,
}: {
  readonly row: BreakRow;
  readonly sent: boolean;
  /** The last break, which can't be taken off. */
  readonly only: boolean;
  readonly unit: string;
  readonly sqft: boolean;
  readonly earlier: EarlierPrices | null;
  readonly approved: ApprovedPrices | null;
  readonly minMarginPct: number;
  readonly readOnly: boolean;
  readonly showPrices: boolean;
  readonly showCosts: boolean;
  readonly showMargins: boolean;
  readonly currency: PriceCurrency;
  readonly onValueChange: (place: BreakPlace, value: number, own: OwnChoices) => void;
  readonly onRemove: (place: BreakPlace) => void;
  readonly onGpChange: (column: CalcColumn, gpPct: number) => void;
  /** Remembers the quantities, margins and prices as they are now; calling it puts them back. */
  readonly restorePoint: () => () => void;
  readonly onPriceChange?: ((column: CalcColumn, price: number | null) => void) | undefined;
  readonly onSentChange?: ((column: CalcColumn, sent: boolean) => void) | undefined;
}) {
  const { column: c, priced: p, typed } = row;
  const label = row.place === "small" ? `small run of ${intText(row.value)}` : intText(row.value);
  // The break's own choices when its quantity began to be typed (see `withBreakValue`).
  const own = useRef<OwnChoices>({ gpPct: undefined, sent: true });
  const realMargin = showPrices && showMargins;
  const twin = foreignTwin(currency);
  const foreign = p ? foreignBreakTotal(p, currency) : null;
  const costs = showPrices && showCosts;
  // A typed price earns more or less an hour than the calculated one by the difference in price.
  const perHour =
    c && p && typeof c.values.perHour === "number"
      ? c.values.perHour + (p.priceOverride ? (p.total - c.total) / c.labourHrs : 0)
      : null;
  const costed = p === undefined ? undefined : { ...p, unitCost: costs ? p.unitCost : null };
  const noCost = costed !== undefined && hasNoCost(costed);
  const was = showPrices && c ? earlierPriceAt(earlier, c.qty) : null;
  const change = was === null || !p ? null : changeFrom(was, p.unitPrice);
  const sells = showPrices && c ? approvedAt(approved, c.qty) : null;
  const offApproved = sells === null || !p ? null : changeFrom(sells, p.unitPrice);
  const minimum = c?.values.minApplied === 1 && !p?.priceOverride;
  // A sq ft bracket is no quantity: the pieces it makes are checked when it is saved.
  const tooMany = (n: number) => (!sqft || row.place === "small") && n > LIMITS.quantity;
  const cell = "border-b px-1 py-1 align-top compact:py-0.5";
  const plain = "leading-8 compact:leading-7";
  const note = "text-muted-foreground block text-[11px] leading-tight whitespace-nowrap";
  const none = <span className="text-muted-foreground/60">—</span>;

  return (
    <tr className={cn(!sent && onSentChange && "text-muted-foreground")}>
      {onSentChange && (
        <td className={cn(cell, "pl-3")}>
          <input
            type="checkbox"
            aria-label={`Send ${label}`}
            className="accent-foreground my-2 block size-4 compact:my-1.5"
            checked={sent && c !== undefined}
            disabled={readOnly || c === undefined}
            onChange={(e) => c && onSentChange(c, e.target.checked)}
          />
        </td>
      )}
      <td className={cn(cell, "text-right")}>
        <CellInput
          cell="quantity"
          label={
            row.place === "small"
              ? `Small-run ${unit}`
              : `${sqft ? "Sq ft bracket" : "Quantity"} ${row.place + 1}`
          }
          shown={intText(row.value)}
          disabled={readOnly}
          // Seven digits with their commas: "1,600,000".
          className="w-22"
          onFocus={() => {
            own.current = {
              gpPct: row.ownGp,
              sent,
              price: { quantity: c?.qty ?? row.value, marks: row.marks },
            };
          }}
          refuses={(n) => (n <= 0 ? "Enter 1 or more." : tooMany(n) ? TOO_MANY : null)}
          restorePoint={restorePoint}
          onType={(text) => {
            const n = readNumber(text) ?? Number.NaN;
            const ok = Number.isInteger(n) && n > 0 && !tooMany(n);
            if (ok) onValueChange(row.place, n, own.current);
            return ok;
          }}
        />
        {row.duplicate && <span className={note}>already a row</span>}
        {sqft && c && (
          <span className={note}>
            {row.place === "small" ? `${unit}, small run` : `${intText(c.qty)} ${unit}`}
          </span>
        )}
        {c?.unpriced !== undefined && (
          <span
            className="text-destructive block text-[11px] font-medium whitespace-nowrap"
            title={c.unpriced}
          >
            No board price
          </span>
        )}
      </td>
      {costs && (
        <td className={cn(cell, plain, WIDE, "text-right whitespace-nowrap")}>
          {p ? unitPriceText(p.unitCost) : none}
          {perHour !== null && (
            <span
              className={note}
              title="The price less board and what is bought in, over the labour hours"
            >
              {formatMoney(perHour)}/h
            </span>
          )}
        </td>
      )}
      <td className={cn(cell, "text-right")}>
        {c && p ? (
          <>
            <CellInput
              cell="margin"
              label={`${realMargin ? "Margin" : "Gross profit"}, ${label}`}
              shown={
                realMargin
                  ? c.unpriced !== undefined && !noCost
                    ? "unknown"
                    : marginText(costed ?? p)
                  : `${gpText(c.gpPct)}%`
              }
              editing={realMargin && p.priceOverride ? p.marginPct.toFixed(1) : gpText(c.gpPct)}
              disabled={readOnly}
              className={cn(
                "w-17",
                realMargin && [
                  "font-medium",
                  // With no cost, or a cost that leaves the board out, a margin says nothing good.
                  noCost || c.unpriced !== undefined
                    ? "text-warning-ink px-1 text-xs md:text-xs"
                    : marginTone(p.marginPct, minMarginPct),
                ],
              )}
              refuses={(n) =>
                n >= 0 && n <= MAX_GP
                  ? null
                  : `Enter a ${realMargin ? "margin" : "gross profit"} from 0 to ${MAX_GP}%. A price in dollars goes under Price each.`
              }
              restorePoint={restorePoint}
              onType={(text) => {
                const clean = text.replace(/[%\s]/g, "");
                const n = readNumber(text) ?? Number.NaN;
                const ok = clean !== "" && Number.isFinite(n) && n >= 0 && n <= MAX_GP;
                if (ok) onGpChange(c, n);
                return ok;
              }}
            />
            {costs && (
              <span className={cn(note, "@md/prices:hidden")}>
                cost {unitPriceText(p.unitCost)}
              </span>
            )}
            {realMargin &&
              (minimum ? (
                <span className={note} title="This quantity is billed at the order minimum.">
                  order minimum
                </span>
              ) : (
                !p.priceOverride &&
                !noCost &&
                !sameMargin(p.marginPct, c.gpPct) && (
                  <span
                    className={note}
                    title={`Set at ${gpText(c.gpPct)}% gross profit. What is added to or taken off the price after it (a printing add-on, banding, a discount, rounding) makes the real margin ${p.marginPct.toFixed(1)}%.`}
                  >
                    set at {gpText(c.gpPct)}%
                  </span>
                )
              ))}
          </>
        ) : (
          none
        )}
      </td>
      {showPrices && (
        <td className={cn(cell, "text-right")}>
          {c && p ? (
            <>
              <CellInput
                cell="price"
                label={`Price each, ${label}`}
                // Two boxes each say their currency, so the first drops its "$".
                shown={twin ? unitPriceText(p.unitPrice).slice(1) : unitPriceText(p.unitPrice)}
                twin={twin}
                decimals={3}
                editing={String(p.unitPrice)}
                disabled={readOnly || onPriceChange === undefined}
                className={cn(
                  "w-20 font-semibold",
                  p.priceOverride && "border-brand bg-brand-soft/40 dark:bg-brand-soft/40",
                  typed?.stale && "border-warning bg-warning-soft dark:bg-warning-soft",
                )}
                refuses={(n) =>
                  n <= 0
                    ? "Enter more than 0, or clear it for the calculated price."
                    : n > LIMITS.price
                      ? `That price is too big. The most is ${formatMoney(LIMITS.price)} each.`
                      : null
                }
                restorePoint={restorePoint}
                onType={(text) => {
                  if (text.trim() === "") {
                    onPriceChange?.(c, null);
                    return true;
                  }
                  const n = readNumber(text) ?? Number.NaN;
                  const ok = Number.isFinite(n) && n > 0 && n <= LIMITS.price;
                  if (ok) onPriceChange?.(c, n);
                  return ok;
                }}
              />
              <span className={cn(note, totals(twin).note)}>
                total {formatMoney(p.total)}
                {twin && foreign !== null && (
                  <span className="block">
                    {formatMoney(foreign)} {twin.other}
                  </span>
                )}
              </span>
              {was !== null && change !== null && (
                <span
                  className={cn(
                    note,
                    (twin !== null || p.unitPrice < was) && "whitespace-normal",
                    p.unitPrice < was && "text-warning-ink font-medium",
                  )}
                  title={`Quote ${earlier?.reference}, which the customer has`}
                >
                  was {formatCadIn(was, currency, unitPriceText)}, {change}
                </span>
              )}
              {sells !== null && (
                <span className={note} title={`What item ${approved?.item} sells at today`}>
                  <span className="block">
                    approved {formatCadIn(sells, currency, unitPriceText)}
                  </span>
                  {offApproved !== null && <span className="block">this is {offApproved}</span>}
                </span>
              )}
              {typed && (
                <span
                  className={cn(note, typed.stale && "text-warning-ink font-medium")}
                  title={
                    typed.stale
                      ? "The quote changed after this price was set"
                      : typed.carried
                        ? "The price sent on the version before this one"
                        : "Typed here, not worked out"
                  }
                >
                  {typed.typedFor !== null
                    ? `typed for ${intText(typed.typedFor)}`
                    : `${typed.stale ? "old, " : ""}${typed.carried ? "as last sent" : "typed"}`}
                </span>
              )}
              {p.priceOverride && (
                <span className={cn(note, "flex items-center justify-end gap-1")}>
                  <span>
                    calc {unitPriceText(p.calcUnitPrice)}
                    {twin && (
                      <span className="block">
                        {unitPriceText(p.calcUnitPrice * twin.per)} {twin.other}
                      </span>
                    )}
                  </span>
                  {!readOnly && onPriceChange && (
                    <button
                      type="button"
                      onClick={() => onPriceChange(c, null)}
                      className="hover:text-foreground relative inline-flex items-center after:absolute after:-inset-1.5"
                      aria-label={`Use the calculated price for ${label}`}
                      title="Use the calculated price"
                    >
                      <RotateCcwIcon className="size-3" />
                    </button>
                  )}
                </span>
              )}
            </>
          ) : (
            none
          )}
        </td>
      )}
      {showPrices && (
        <td
          className={cn(
            cell,
            plain,
            totals(twin).column,
            "text-right whitespace-nowrap",
            readOnly && "pr-3",
          )}
          data-testid="break-total"
        >
          {p ? formatMoney(p.total) : none}
          {twin && foreign !== null && (
            <span className={note}>
              {formatMoney(foreign)} {twin.other}
            </span>
          )}
        </td>
      )}
      {!readOnly && (
        <td className={cn(cell, "pr-1.5 pl-0")}>
          {!only && (
            <button
              type="button"
              onClick={() => onRemove(row.place)}
              aria-label={`Remove ${label}`}
              title={`Remove ${label}`}
              className="text-muted-foreground hover:bg-muted hover:text-foreground my-1 flex size-6 items-center justify-center rounded-md compact:my-0.5"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

/**
 * One number of a row. It shows `shown` until it is focused, then `editing` (the number to
 * type over), and commits every keystroke `onType` accepts.
 */
function CellInput({
  cell,
  label,
  shown,
  editing = shown,
  twin = null,
  decimals,
  disabled,
  className,
  refuses,
  onFocus,
  onType,
  restorePoint,
}: {
  readonly cell: "quantity" | "margin" | "price";
  readonly label: string;
  readonly shown: string;
  readonly editing?: string | undefined;
  readonly twin?: PriceTwin | null | undefined;
  /** The decimals a price shows, in `twin`'s box too. */
  readonly decimals?: number | undefined;
  readonly disabled: boolean;
  readonly className?: string | undefined;
  readonly onFocus?: (() => void) | undefined;
  /** Why it can't have a number, said under the box; null when it can. */
  readonly refuses: (value: number) => string | null;
  /** Takes the text; false when it is not a value this field can have. */
  readonly onType: (text: string) => boolean;
  readonly restorePoint: () => () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const entered = useRef(false);
  /** What was there when the box was entered, put back when the first keys of a refused text were taken ("2" of "2.5"). */
  const undo = useRef<{ taken: boolean; readonly was: string; readonly put: () => void }>({
    taken: false,
    was: "",
    put: () => {},
  });
  // Select the number once the one to type over is in the field. A price in two currencies enters
  // here from either of its boxes, and selecting the other one would take the cursor to it.
  useLayoutEffect(() => {
    if (!entered.current || text === null) return;
    entered.current = false;
    const at = document.activeElement;
    if (at instanceof HTMLInputElement && at.closest("td") === input.current?.closest("td")) {
      at.select();
    }
  }, [text]);
  return (
    <PriceInput
      twin={twin}
      decimals={decimals}
      least={decimals}
      twinCell={`${cell}-twin`}
      reads={cell === "quantity" ? "whole" : cell === "margin" ? "percent" : "number"}
      refuses={refuses}
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={bad || undefined}
      data-cell={cell}
      disabled={disabled}
      value={text ?? shown}
      onFocus={(e) => {
        input.current = e.currentTarget;
        onFocus?.();
        // Something typed that could not be read is still in the box: it stays, to be put right.
        if (text !== null) return;
        undo.current = { taken: false, was: editing, put: restorePoint() };
        entered.current = true;
        setText(editing);
      }}
      onBlur={() => {
        setText(null);
        setBad(false);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const taken = onType(e.target.value);
        if (!taken && undo.current.taken) undo.current.put();
        undo.current.taken = taken;
        setBad(!taken && e.target.value.trim() !== "");
      }}
      onKeyDown={(e) => {
        // Back to what the box had when it was entered, as Escape does in a spreadsheet.
        if (e.key !== "Escape" || text === null) return;
        if (undo.current.taken) undo.current.put();
        undo.current.taken = false;
        setText(undo.current.was);
        setBad(false);
      }}
      className={cn("ml-auto h-9 px-1.5 text-right text-[13px] tabular-nums", className)}
    />
  );
}
