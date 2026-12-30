import { useAtomValue } from "@effect/atom-react";
import type { BoardSpec, StockSheet } from "@rl-one/domain";
import {
  boardHasUpgrades,
  inchesText,
  intText,
  isHexBoard,
  rankStockSheets,
  type StockSheetFit,
  type StockSheetPiece,
  stockBoardQuery,
  stockBoardText,
} from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/format";
import { stockSheetsAtom } from "@/rpc/stock-sheets";
import { QuoteHint, QuoteSection } from "./fields.tsx";

/**
 * The "Stock sheets" card (docs/quoting.md, "Stock sheets"; rl-erp round 21): the full stock
 * sheets on hand for the quote's board, each with its number up per piece, trim and board used,
 * least trim first, and a Use button. The quote type decides the pieces, whether they may turn, and
 * what Use writes into its inputs.
 */

/** Sheets shown before "n more in Inventory". */
const MAX_ROWS = 8;

const PLAIN_NOTE = "Stock sheets are plain board: this quote has upgrades.";

function FitLine({ fit, what }: { readonly fit: StockSheetFit; readonly what: string }) {
  const name = (label: string) => (label ? `${label} ` : "");
  if (!fit.fits) {
    return (
      <>
        {fit.per.some((p) => p.up > 0)
          ? fit.per
              .map((p) => `${name(p.label)}${p.up > 0 ? `${p.up} up` : "doesn’t fit"}`)
              .join(" · ")
          : `${what} doesn’t fit`}
      </>
    );
  }
  return (
    <>
      {fit.per.map((p, i) => (
        <Fragment key={`${p.label}-${i}`}>
          {i > 0 && " · "}
          {name(p.label)}
          <b>{p.up} up</b>
        </Fragment>
      ))}{" "}
      · trim {fit.trimPct.toFixed(1)}% · {(100 - fit.trimPct).toFixed(1)}% board used
    </>
  );
}

interface StockSheetListProps {
  readonly board: BoardSpec;
  /** What is cut from the sheet; none (a custom line with no blank) offers every sheet. */
  readonly pieces: ReadonlyArray<StockSheetPiece>;
  readonly rotate: boolean;
  readonly onUse: (sheet: StockSheet) => void;
  readonly readOnly: boolean;
  /** What doesn't fit, when nothing does: "Blank", "Pad". */
  readonly what?: string;
}

/**
 * The stock sheets on hand for `board`, best fit first: size, on hand, part number, number up,
 * trim and the board used, with Use on the sheets the pieces fit. Shared by the Stock sheets
 * card and the popup "Stock sheet" opens on the quote.
 */
function StockSheetList({
  board,
  pieces,
  rotate,
  onUse,
  readOnly,
  what = "Blank",
  limit,
}: StockSheetListProps & {
  /** Sheets shown before "n more in Inventory"; all when undefined. */
  readonly limit?: number;
}) {
  const query = stockBoardQuery(board);
  const result = useAtomValue(stockSheetsAtom(query));
  const upgrades = boardHasUpgrades(board);
  // Hex is priced at what its sheet cost, so its sheets say it.
  const hex = isHexBoard(board);
  const sheets = AsyncResult.isSuccess(result) ? result.value : null;
  const ranked = useMemo(
    () => (sheets ? rankStockSheets(sheets, pieces, rotate) : []),
    [sheets, pieces, rotate],
  );
  const shown = limit === undefined ? ranked : ranked.slice(0, limit);
  if (sheets === null) {
    return AsyncResult.isFailure(result) ? (
      <p className="text-critical-ink text-sm">Couldn't load the stock sheets.</p>
    ) : (
      <Skeleton className="h-12 w-full" />
    );
  }
  if (ranked.length === 0) {
    return (
      <QuoteHint>No full sheets of this board on hand.{upgrades ? ` ${PLAIN_NOTE}` : ""}</QuoteHint>
    );
  }
  return (
    <>
      {upgrades && <QuoteHint>{PLAIN_NOTE}</QuoteHint>}
      <ul className="divide-border/70 divide-y">
        {shown.map((s) => {
          const size = `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)}`;
          const allocated = s.physical - s.onHand;
          return (
            <li
              key={s.partId}
              aria-label={size}
              data-testid={`stock-sheet-${s.partNo}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0 text-sm">
                <b className="tabular-nums">{size}</b>{" "}
                <span className="text-muted-foreground text-xs">
                  {intText(s.onHand)} on hand
                  {allocated > 0 ? ` (${intText(allocated)} more allocated)` : ""}
                  {s.locations.length > 0 ? ` · ${s.locations.join(", ")}` : ""}
                </span>
                <div className="text-xs tabular-nums">
                  {pieces.length > 0 && <FitLine fit={s.fit} what={what} />}
                  {hex && (
                    <span className="text-muted-foreground">
                      {pieces.length > 0 && " · "}
                      {s.unitCost === null
                        ? "no cost on file: type a price"
                        : `${formatMoney(s.unitCost)} a sheet`}
                    </span>
                  )}
                </div>
              </div>
              {(s.fit.fits || pieces.length === 0) && !readOnly && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Use ${size}`}
                  onClick={() => onUse(s)}
                >
                  Use
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {ranked.length > shown.length && (
        <QuoteHint>
          {ranked.length - shown.length} more in{" "}
          <Link to="/stock" className="underline underline-offset-4">
            Inventory
          </Link>
          .
        </QuoteHint>
      )}
    </>
  );
}

export function StockSheetsCard(props: StockSheetListProps) {
  return (
    <section aria-label="Stock sheets">
      <QuoteSection
        title="Stock sheets"
        hint={`full sheets on hand · ${stockBoardText(stockBoardQuery(props.board))}`}
      >
        <StockSheetList {...props} limit={MAX_ROWS} />
      </QuoteSection>
    </section>
  );
}

/**
 * The popup picking "Stock sheet" opens on a quote (Trello: "Stock sheet pick requirement"):
 * the same list as the Stock sheets card, every sheet, so the sheet is chosen there and then.
 * Use writes it into the quote and closes; closing without one keeps the typed stock size.
 */
export function StockSheetDialog({
  open,
  onOpenChange,
  onUse,
  closeLabel = "Type a size instead",
  ...props
}: StockSheetListProps & {
  readonly open: boolean;
  /** What closing without a sheet does. */
  readonly closeLabel?: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose a stock sheet</DialogTitle>
          <DialogDescription>
            Full sheets on hand of {stockBoardText(stockBoardQuery(props.board))}
            {props.pieces.length > 0
              ? ", least trim first, with the share of each sheet the job uses."
              : ", most on hand first."}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1">
          <StockSheetList
            {...props}
            onUse={(sheet) => {
              onUse(sheet);
              onOpenChange(false);
            }}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {closeLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
