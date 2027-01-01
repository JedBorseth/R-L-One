import type { BoardSpec } from "@rl-one/domain";
import {
  type BoardBreak,
  type BoardLadderBook,
  type BoardOrder,
  type BoardOrderBreaks,
  type BoardUpgradeCell,
  type BoardUpgradeTable,
  boardLadder,
  boardMoney,
  boardMoneyIn,
  boardOrderBreaks,
  boardSpecForOrder,
  boardUpgradeTable,
  bookInsertCharge,
  type CalcColumn,
  type CalcResult,
  columnBoardOrder,
  DEFAULT_BOARD_GRADE,
  fitLinerUpgrades,
  intText,
  normalizeBoardSpec,
  type QuoteBoard,
  type QuotingContext,
  withoutCustomBoard,
} from "@rl-one/domain/quoting";
import { useId, useMemo } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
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
import { PriceBookLink } from "../price-book-link";

/**
 * Board prices by supplier (docs/quoting.md; the owner's request, December 2026): every
 * supplier's whole price list for a board of the quote, with the tier each quantity lands in, and
 * per quantity the supplier price breaks a few more sheets would reach, and what every liner,
 * upgrade and extra adds at each supplier. The maths is `boardLadder`, `boardOrderBreaks` and
 * `boardUpgradeTable` in @rl-one/domain/quoting; this only lays it out.
 *
 * One panel for each corrugated board the quote prices from the books (`quoteBoards`). Supplier prices are costs: the editor shows it only to staff with
 * `prices.view` and `costs.view`.
 */

export function BoardPrices({
  quoteBoard,
  result,
  ctx,
  unit,
  readOnly,
  onBoardChange,
}: {
  readonly quoteBoard: QuoteBoard;
  readonly result: CalcResult;
  readonly ctx: QuotingContext;
  /** "boxes", "partitions", ... */
  readonly unit: string;
  readonly readOnly: boolean;
  /** The board with another supplier ("Use"), an upgrade added, or the insert charge ticked. */
  readonly onBoardChange: (next: BoardSpec) => void;
}) {
  const { board: raw, columnOf, ownPrice, shortSideFirst: shortFirst } = quoteBoard;
  const data = useMemo(() => {
    const n = normalizeBoardSpec(raw);
    const spec: BoardSpec = n.grade ? n : { ...n, grade: DEFAULT_BOARD_GRADE[n.wall] };
    const cols = result.columns.filter((c) => c.qty > 0).map(columnOf);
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
    const upgrades = boardUpgradeTable(ctx.board, spec, orders[0]?.msf ?? 0);
    return { spec, cols, orders, ladder, breaks, upgrades };
  }, [raw, columnOf, result, ctx, shortFirst]);

  if (!ctx.board.books.some((b) => b.active)) return null;
  const { spec, cols, orders, ladder, breaks, upgrades } = data;
  const canMake = ladder.books.filter((b) => b.ok);
  const cannot = ladder.books.filter((b) => !b.ok);
  const custom = spec.custom;
  const typedPrice = !custom && ownPrice;
  const title = quoteBoard.label === null ? "Board prices" : `Board prices: ${quoteBoard.label}`;
  const pct = Number(ctx.settings.nearBreakPct) || 15;

  return (
    <section aria-label={title} className="min-w-0">
      <Panel
        title={title}
        description="Every supplier's price list for this board, in CAD. For buying the board; never on the quote."
        contentClassName="space-y-5"
      >
        {custom && (
          <p className="text-muted-foreground text-sm">
            This quote is on a custom board at{" "}
            {boardMoneyIn(custom.perMSF, custom.currency, ctx.settings.fxUSDCAD)}
            /MSF, price typed; what the suppliers' lists charge for the same board is for
            comparison.
          </p>
        )}
        {typedPrice && (
          <p className="text-muted-foreground text-sm">
            This quote is priced at your own $/MSF; the supplier prices are for comparison.
          </p>
        )}
        {!custom && !typedPrice && (
          <InsertCharge
            board={raw}
            suppliers={canMake.map((b) => b.bookCode)}
            ctx={ctx}
            readOnly={readOnly}
            onChange={onBoardChange}
          />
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
                    custom={custom !== undefined}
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
                Supplier is Auto: the quote takes the board's preferred supplier (Setup, Board
                grades), or the cheapest at each quantity where it has none.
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
                onUse={() => onBoardChange({ ...withoutCustomBoard(raw), supplier: b.bookCode })}
              />
            ))}
          </section>
        )}

        {!custom && upgrades.rows.length > 0 && upgrades.books.some((b) => b.ok) && (
          <UpgradesBySupplier
            table={upgrades}
            at={cols[0] ? `${intText(cols[0].qty)} ${unit}` : null}
            readOnly={readOnly}
            onAdd={(next) => {
              // A white top leaves fewer kraft liners for an upgrade priced per liner.
              const fitted = fitLinerUpgrades(ctx.board, spec, next);
              if (fitted.changes.length > 0) toast.warning(fitted.changes.join(" "));
              onBoardChange(fitted.spec);
            }}
          />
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
// The insert charge

/**
 * Adds the supplier's insert charge to the board. Off until ticked: the price lists don't say
 * when it applies (docs/departures.md). Shown when a supplier that can make the board has one.
 */
function InsertCharge({
  board,
  suppliers,
  ctx,
  readOnly,
  onChange,
}: {
  readonly board: BoardSpec;
  /** The codes of the price books that can make the board. */
  readonly suppliers: ReadonlyArray<string>;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
  readonly onChange: (next: BoardSpec) => void;
}) {
  const id = useId();
  const on = board.insertCharge === true;
  const charges = suppliers.flatMap((code) => {
    const book = ctx.board.books.find((b) => b.code === code);
    const charge = book ? bookInsertCharge(book) : null;
    return book && charge ? [{ book, charge }] : [];
  });
  if (!on && charges.length === 0) return null;
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={on}
        disabled={readOnly}
        aria-describedby={`${id}-help`}
        onCheckedChange={(checked) => {
          const { insertCharge: _, ...rest } = board;
          onChange(checked === true ? { ...rest, insertCharge: true } : rest);
        }}
      />
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="text-sm font-normal">
          Add the supplier's insert charge
        </Label>
        <p id={`${id}-help`} className="text-muted-foreground text-xs tabular-nums">
          {charges.length > 0
            ? `Once an order, on this board's cost. ${charges
                .map(
                  ({ book, charge }) =>
                    `${book.name}: ${formatNumber(charge.pct)}%, at least ${boardMoneyIn(charge.min, book.currency, ctx.settings.fxUSDCAD)}`,
                )
                .join("; ")}.`
            : "No supplier that makes this board lists one, so nothing is added."}
        </p>
      </div>
    </div>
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
  custom,
}: {
  readonly col: CalcColumn;
  readonly order: BoardOrder;
  readonly breaks: BoardOrderBreaks;
  readonly unit: string;
  readonly pct: number;
  /** The quote's board is typed on the quote: no supplier's list has the price it uses. */
  readonly custom: boolean;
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
            : custom
              ? "The quote's board is priced at what you typed, whatever the order size."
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
        <h4 className="text-sm font-semibold">
          <PriceBookLink book={book.bookCode}>{book.supplier}</PriceBookLink>
        </h4>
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
      <Table data-many-lines="" className="tabular-nums">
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
                    <span className="text-muted-foreground ml-2 text-xs">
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

// ---------------------------------------------------------------------------------------
// Upgrades by supplier

/** "+$10.00", with the US$ figure, set-up and the pricer's note under it; "—" when not listed. */
function UpgradeCell({
  cell,
  usd,
}: {
  readonly cell: BoardUpgradeCell | null;
  readonly usd: boolean;
}) {
  if (!cell?.ok)
    return (
      <span className="text-muted-foreground" title={cell?.reason || undefined}>
        —<span className="sr-only"> not listed</span>
      </span>
    );
  const flat = Math.abs(cell.perMSFCAD) < 0.005;
  return (
    <>
      {!(flat && cell.note) && (
        <span className="font-medium">
          {cell.perMSFCAD < -0.005 ? "−" : "+"}
          {boardMoney(Math.abs(cell.perMSFCAD), "CAD")}
        </span>
      )}
      {usd && !flat && (
        <span className="text-muted-foreground block text-xs">
          {boardMoney(Math.abs(cell.perMSF), "USD")}
        </span>
      )}
      {cell.setupCharge > 0.005 && (
        <span className="text-muted-foreground block text-xs">
          + {formatMoney(cell.setupCharge)} set-up
        </span>
      )}
      {cell.note && (
        <span className="text-muted-foreground block text-xs whitespace-normal">{cell.note}</span>
      )}
    </>
  );
}

function UpgradesBySupplier({
  table,
  at,
  readOnly,
  onAdd,
}: {
  readonly table: BoardUpgradeTable;
  /** "1,000 boxes": the quantity the plain board is priced at. */
  readonly at: string | null;
  readonly readOnly: boolean;
  readonly onAdd: (next: BoardSpec) => void;
}) {
  // Suppliers that make the plain board; the others are under "Can't make this board".
  const shown = table.books.map((b, i) => ({ b, i })).filter(({ b }) => b.ok);
  return (
    <section aria-label="Upgrades by supplier" className="space-y-2">
      <h3 className="text-sm font-semibold">Upgrades by supplier</h3>
      <p className="text-muted-foreground text-xs">
        What each option adds per MSF to the plain board (kraft liner, nothing else), in CAD
        {at ? `, at ${at}` : ""}.
      </p>
      <div className="rounded-lg border">
        <Table data-many-lines="" className="tabular-nums">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-muted-foreground h-8 px-3 text-xs">Option</TableHead>
              {shown.map(({ b }) => (
                <TableHead
                  key={b.bookCode}
                  className="text-foreground h-8 px-3 text-right text-xs font-semibold"
                >
                  {b.supplier}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="hover:bg-transparent">
              <TableCell className="px-3 py-1.5 whitespace-normal">Plain board</TableCell>
              {shown.map(({ b }) => (
                <TableCell key={b.bookCode} className="px-3 py-1.5 text-right align-top">
                  <span className="font-medium">{boardMoney(b.perMSFCAD, "CAD")}</span>
                  {b.currency === "USD" && (
                    <span className="text-muted-foreground block text-xs">
                      {boardMoney(b.perMSF, "USD")}
                    </span>
                  )}
                  <span className="text-muted-foreground block text-xs">{b.tierLabel}</span>
                </TableCell>
              ))}
            </TableRow>
            {table.rows.map((row) => (
              <TableRow
                key={row.key}
                className={cn("hover:bg-transparent", row.on && "bg-info-soft")}
              >
                <TableCell className="px-3 py-1.5 align-top whitespace-normal">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{row.label}</span>
                    {row.on ? (
                      <Badge variant="outline">On this quote</Badge>
                    ) : (
                      !readOnly && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          aria-label={`Add ${row.label}`}
                          onClick={() => onAdd(row.add)}
                        >
                          Add
                        </Button>
                      )
                    )}
                  </span>
                </TableCell>
                {shown.map(({ b, i }) => (
                  <TableCell key={b.bookCode} className="px-3 py-1.5 text-right align-top">
                    <UpgradeCell cell={row.cells[i] ?? null} usd={b.currency === "USD"} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
