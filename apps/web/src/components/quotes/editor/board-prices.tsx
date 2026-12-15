import type { BoardSpec, QuoteTypeId } from "@rl-one/domain";
import {
  type BaseInputs,
  type BoardBreak,
  type BoardLadderBook,
  type BoardOrder,
  type BoardOrderBreaks,
  boardLadder,
  boardMoney,
  boardOrderBreaks,
  boardSpecForOrder,
  type CalcColumn,
  type CalcResult,
  columnBoardOrder,
  DEFAULT_BOARD_GRADE,
  intText,
  normalizeBoardSpec,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import { useMemo } from "react";
import { Panel } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Board prices by supplier (docs/quoting.md; the owner's request, December 2026): every
 * supplier's whole price list for the quote's board, with the tier each quantity lands in, and
 * per quantity the supplier price breaks a few more sheets would reach. The maths is
 * `boardLadder` / `boardOrderBreaks` in @rl-one/domain/quoting; this only lays it out.
 *
 * For the quote types that price one corrugated board from the price books: the box types and
 * corrugated partitions. Supplier prices are costs: the editor shows it only to staff with
 * `prices.view` and `costs.view`.
 */

/** Box types and partitions keep one `board: BoardSpec` priced through `ctx.board`. */
const ONE_BOARD_TYPES: ReadonlySet<QuoteTypeId> = new Set([
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
  "partition",
]);

/** The board a quote prices from the books, or null when it has none (chipboard, other types). */
export const quoteBoard = (quoteType: QuoteTypeId, inputs: BaseInputs): BoardSpec | null => {
  if (!ONE_BOARD_TYPES.has(quoteType)) return null;
  const i = inputs as BaseInputs & { readonly board?: BoardSpec; readonly material?: string };
  if (!i.board) return null;
  if (quoteType === "partition" && i.material !== "board") return null;
  return i.board;
};

export function BoardPrices({
  quoteType,
  inputs,
  result,
  ctx,
  unit,
  readOnly,
  onBoardChange,
}: {
  readonly quoteType: QuoteTypeId;
  /** The quote's inputs as the engine read them. */
  readonly inputs: BaseInputs;
  readonly result: CalcResult;
  readonly ctx: QuotingContext;
  /** "boxes", "partitions", ... */
  readonly unit: string;
  readonly readOnly: boolean;
  /** The board with its supplier set to a price book's code ("Use"). */
  readonly onBoardChange: (next: BoardSpec) => void;
}) {
  const raw = quoteBoard(quoteType, inputs);
  const shortFirst = quoteType === "partition";
  const data = useMemo(() => {
    if (!raw) return null;
    const n = normalizeBoardSpec(raw);
    const spec: BoardSpec = n.grade ? n : { ...n, grade: DEFAULT_BOARD_GRADE[n.wall] };
    const cols = result.columns.filter((c) => c.qty > 0);
    const orders = cols.map(columnBoardOrder);
    const ladder = boardLadder(
      ctx.board,
      boardSpecForOrder(
        spec,
        orders.find((o) => o.lines.length > 0),
        shortFirst,
      ),
      orders.map((o) => o.msf),
    );
    const breaks = orders.map((o) =>
      boardOrderBreaks(ctx.board, spec, o, {
        nearBreakPct: ctx.settings.nearBreakPct,
        shortSideFirst: shortFirst,
      }),
    );
    return { spec, cols, orders, ladder, breaks };
  }, [raw, result, ctx, shortFirst]);

  if (!data || !ctx.board.books.some((b) => b.active)) return null;
  const { spec, cols, orders, ladder, breaks } = data;
  const canMake = ladder.books.filter((b) => b.ok);
  const cannot = ladder.books.filter((b) => !b.ok);
  const typedPrice = Number((inputs as { readonly msfOverride?: unknown }).msfOverride) > 0;
  const pct = Number(ctx.settings.nearBreakPct) || 15;

  return (
    <section aria-label="Board prices" className="min-w-0">
      <Panel
        title="Board prices"
        description="Every supplier's price list for this board, in CAD. For buying the board; never on the quote."
        contentClassName="space-y-5"
      >
        {typedPrice && (
          <p className="text-muted-foreground text-sm">
            This quote is priced at your own $/MSF; the supplier prices are for comparison.
          </p>
        )}
        {canMake.length === 0 ? (
          <p className="text-sm">
            <span className="font-semibold">No supplier lists this board.</span>{" "}
            <span className="text-muted-foreground">Each supplier's reason is below.</span>
          </p>
        ) : (
          cols.length > 0 && (
            <section aria-label="Price breaks" className="space-y-2">
              <h3 className="text-sm font-semibold">Price breaks for each quantity</h3>
              <ul className="space-y-3">
                {cols.map((c, i) => (
                  <ColumnBreaks
                    key={c.key}
                    col={c}
                    order={orders[i]!}
                    breaks={breaks[i]!}
                    unit={unit}
                    pct={pct}
                  />
                ))}
              </ul>
            </section>
          )
        )}

        {canMake.length > 0 && (
          <section aria-label="Every supplier's prices" className="space-y-3">
            <h3 className="text-sm font-semibold">Every supplier's prices</h3>
            {spec.supplier === "auto" && (
              <p className="text-muted-foreground text-xs">
                Supplier is Auto: the quote takes the cheapest at each quantity.
              </p>
            )}
            {canMake.map((b) => (
              <SupplierLadder
                key={b.bookCode}
                book={b}
                cols={cols}
                cheapest={ladder.cheapest}
                inUse={spec.supplier === b.bookCode}
                readOnly={readOnly}
                onUse={() => onBoardChange({ ...(raw ?? spec), supplier: b.bookCode })}
              />
            ))}
          </section>
        )}

        {cannot.length > 0 && (
          <section aria-label="Suppliers that can't make it" className="space-y-1.5">
            <h3 className="text-sm font-semibold">Can't make this board</h3>
            <ul className="text-sm">
              {cannot.map((b) => (
                <li key={b.bookCode || b.supplier} className="py-0.5">
                  <span className="font-medium">{b.supplier}</span>
                  <span className="text-muted-foreground">: {b.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </Panel>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Breaks for one quantity

/** "1,000 sheets", "667 + 334 sheets" or "9.00 MSF". */
const orderText = (order: BoardOrder) => {
  const msf = `${formatNumber(order.msf)} MSF`;
  if (!order.lines.length) return msf;
  const sheets = order.lines.map((l) => intText(l.sheets)).join(" + ");
  return `${sheets} sheets, ${msf}`;
};

/** "1,010 sheets (+10)", "667 + 334 sheets (+67, +34)" or "25.00 MSF (+1.00)". */
const reachText = (b: BoardBreak) => {
  if (b.sheets !== null && b.extraSheets !== null)
    return `${intText(b.sheets)} sheets (+${intText(b.extraSheets)})`;
  if (b.lines.length)
    return `${b.lines.map((l) => intText(l.sheets)).join(" + ")} sheets (${b.lines
      .map((l) => `+${intText(l.extraSheets)}`)
      .join(", ")})`;
  return `${formatNumber(b.msf)} MSF (+${formatNumber(b.extraMsf)})`;
};

/** "the extra 10 sheets", "the extra sheets" or "the extra 1.00 MSF". */
const extraText = (b: BoardBreak) =>
  b.extraSheets !== null
    ? `the extra ${intText(b.extraSheets)} ${b.extraSheets === 1 ? "sheet" : "sheets"}`
    : b.lines.length
      ? "the extra sheets"
      : `the extra ${formatNumber(b.extraMsf)} MSF`;

const perMsf = (n: number) => `${boardMoney(n, "CAD")}/MSF`;

function ColumnBreaks({
  col,
  order,
  breaks,
  unit,
  pct,
}: {
  readonly col: CalcColumn;
  readonly order: BoardOrder;
  readonly breaks: BoardOrderBreaks;
  readonly unit: string;
  readonly pct: number;
}) {
  const quoted = breaks.suppliers.find((s) => s.quoted && s.ok) ?? null;
  const items: Array<{ key: string; tone: "save" | "quiet"; text: string }> = [];
  if (quoted?.now) {
    for (const b of quoted.breaks) {
      const head = `${quoted.supplier}'s ${b.tier.label} price starts at ${reachText(b)}: ${perMsf(
        quoted.now.perMSFCAD,
      )} → ${perMsf(b.perMSFCAD)}`;
      if (b.worthIt)
        items.push({
          key: `${quoted.bookCode}:${b.tier.key}`,
          tone: "save",
          text: `${head}, board ${formatMoney(quoted.now.cost)} → ${formatMoney(b.cost)}. Order ${extraText(b)} and save ${formatMoney(b.saves)}.`,
        });
      else if (b.close)
        items.push({
          key: `${quoted.bookCode}:${b.tier.key}`,
          tone: "quiet",
          text: `${head}, but ${extraText(b)} cost ${formatMoney(-b.saves)} more (board ${formatMoney(quoted.now.cost)} → ${formatMoney(b.cost)}).`,
        });
    }
  }
  // Another supplier's break that beats the quote's board as it stands, and that supplier now.
  for (const s of breaks.suppliers) {
    if (s.quoted || !s.ok || !s.now) continue;
    for (const b of s.breaks) {
      if (!b.worthIt || b.savesVsQuote === null || !quoted?.now) continue;
      items.push({
        key: `${s.bookCode}:${b.tier.key}`,
        tone: "save",
        text: `${s.supplier}'s ${b.tier.label} price starts at ${reachText(b)}: ${perMsf(
          b.perMSFCAD,
        )}, board ${formatMoney(b.cost)} against ${formatMoney(quoted.now.cost)} from ${quoted.supplier} now. Use ${s.supplier} and order ${extraText(b)} to save ${formatMoney(b.savesVsQuote)}.`,
      });
    }
  }

  return (
    <li className="space-y-1.5">
      <p className="text-sm tabular-nums">
        <span className="font-medium">
          {intText(col.qty)} {unit}
        </span>
        <span className="text-muted-foreground">
          : {orderText(order)}
          {quoted?.now ? `, ${quoted.supplier} ${quoted.now.tier.label}` : ""}
        </span>
      </p>
      {items.length > 0 ? (
        <ul className="space-y-1.5">
          {items.map((it) => (
            <li
              key={it.key}
              className={cn(
                "rounded-lg px-3 py-2 text-sm tabular-nums [overflow-wrap:anywhere]",
                it.tone === "save"
                  ? "bg-success-soft text-success-ink font-medium"
                  : "text-muted-foreground bg-muted/60",
              )}
            >
              {it.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">
          {quoted
            ? `No price break within ${formatNumber(pct)}% of this order.`
            : "The quote's board has no supplier price at this quantity."}
        </p>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------------------
// One supplier's ladder

function SupplierLadder({
  book,
  cols,
  cheapest,
  inUse,
  readOnly,
  onUse,
}: {
  readonly book: BoardLadderBook;
  readonly cols: ReadonlyArray<CalcColumn>;
  readonly cheapest: ReadonlyArray<string | null>;
  readonly inUse: boolean;
  readonly readOnly: boolean;
  readonly onUse: () => void;
}) {
  const cheapAt = cols.filter((_, j) => cheapest[j] === book.bookCode);
  const usd = book.currency === "USD";
  const hasSetup = book.steps.some((s) => s.setupCharge > 0);
  return (
    <section
      aria-label={book.supplier}
      className={cn("rounded-lg border", cheapAt.length > 0 && "border-success")}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
        <h4 className="text-sm font-semibold">{book.supplier}</h4>
        <span className="text-muted-foreground text-xs">
          {book.currency}
          {usd ? ` at ${book.fx}` : ""}
        </span>
        {cheapAt.length > 0 && (
          <Badge className="bg-success-soft text-success-ink">
            {cheapAt.length === cols.length
              ? "Cheapest"
              : `Cheapest at ${cheapAt.map((c) => intText(c.qty)).join(", ")}`}
          </Badge>
        )}
        {inUse && <Badge variant="outline">In use</Badge>}
        {!readOnly && !inUse && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="ml-auto"
            aria-label={`Use ${book.supplier}`}
            onClick={onUse}
          >
            Use
          </Button>
        )}
      </div>
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="text-muted-foreground h-8 px-3 text-xs">Tier</TableHead>
            {usd && (
              <TableHead className="text-muted-foreground h-8 px-3 text-right text-xs">
                US$/MSF
              </TableHead>
            )}
            <TableHead className="text-muted-foreground h-8 px-3 text-right text-xs">
              $/MSF
            </TableHead>
            {hasSetup && (
              <TableHead className="text-muted-foreground h-8 px-3 text-right text-xs">
                Set-up
              </TableHead>
            )}
            <TableHead className="text-muted-foreground h-8 px-3 text-xs">This quote</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {book.steps.map((s) => {
            const idx = s.tier.index ?? -1;
            const here = cols.filter((_, j) => book.landsIn[j] === idx);
            return (
              <TableRow
                key={s.tier.key || idx}
                className={cn("hover:bg-transparent", here.length > 0 && "bg-info-soft")}
              >
                <TableCell className="px-3 py-1.5">
                  {s.tier.label}
                  {s.pricedAs && (
                    <span className="text-muted-foreground block text-xs">
                      no price listed; {s.pricedAs} price
                    </span>
                  )}
                </TableCell>
                {usd && (
                  <TableCell className="text-muted-foreground px-3 py-1.5 text-right">
                    {s.ok ? boardMoney(s.perMSF, "USD") : "—"}
                  </TableCell>
                )}
                <TableCell className="px-3 py-1.5 text-right font-medium">
                  {s.ok ? boardMoney(s.perMSFCAD, "CAD") : "—"}
                </TableCell>
                {hasSetup && (
                  <TableCell className="text-muted-foreground px-3 py-1.5 text-right">
                    {s.setupCharge > 0 ? formatMoney(s.setupCharge) : "—"}
                  </TableCell>
                )}
                <TableCell className="text-info-ink px-3 py-1.5 text-xs font-medium whitespace-normal">
                  {here.length > 0 &&
                    here
                      .map(
                        (c) =>
                          `${intText(c.qty)}${book.belowMin[cols.indexOf(c)] ? " (below the minimum)" : ""}`,
                      )
                      .join(", ")}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
