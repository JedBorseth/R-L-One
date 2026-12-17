import { useAtomValue } from "@effect/atom-react";
import type { BoardSpec, StockSheet } from "@rl-one/domain";
import {
  boardHasUpgrades,
  inchesText,
  intText,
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
import { Skeleton } from "@/components/ui/skeleton";
import { stockSheetsAtom } from "@/rpc/stock-sheets";
import { QuoteHint, QuoteSection } from "./fields.tsx";

/**
 * The "Stock sheets" card (docs/quoting.md, "Stock sheets"; rl-erp round 21): the full stock
 * sheets on hand for the quote's board, each with its number up per piece and trim, least
 * trim first, and a Use button. The quote type decides the pieces, whether they may turn, and
 * what Use writes into its inputs.
 */

/** Sheets shown before "n more in Stock". */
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
      · trim {fit.trimPct.toFixed(1)}%
    </>
  );
}

export function StockSheetsCard({
  board,
  pieces,
  rotate,
  onUse,
  readOnly,
  what = "Blank",
}: {
  readonly board: BoardSpec;
  readonly pieces: ReadonlyArray<StockSheetPiece>;
  readonly rotate: boolean;
  readonly onUse: (sheet: StockSheet) => void;
  readonly readOnly: boolean;
  /** What doesn't fit, when nothing does: "Blank", "Pad". */
  readonly what?: string;
}) {
  const query = stockBoardQuery(board);
  const result = useAtomValue(stockSheetsAtom(query));
  const upgrades = boardHasUpgrades(board);
  const sheets = AsyncResult.isSuccess(result) ? result.value : null;
  const ranked = useMemo(
    () => (sheets ? rankStockSheets(sheets, pieces, rotate) : []),
    [sheets, pieces, rotate],
  );
  return (
    <section aria-label="Stock sheets">
      <QuoteSection title="Stock sheets" hint={`full sheets on hand · ${stockBoardText(query)}`}>
        {sheets === null ? (
          AsyncResult.isFailure(result) ? (
            <p className="text-critical-ink text-sm">Couldn't load the stock sheets.</p>
          ) : (
            <Skeleton className="h-12 w-full" />
          )
        ) : ranked.length === 0 ? (
          <QuoteHint>
            No full sheets of this board on hand.{upgrades ? ` ${PLAIN_NOTE}` : ""}
          </QuoteHint>
        ) : (
          <>
            {upgrades && <QuoteHint>{PLAIN_NOTE}</QuoteHint>}
            <ul className="divide-border/70 divide-y">
              {ranked.slice(0, MAX_ROWS).map((s) => {
                const size = `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)}`;
                const allocated = s.physical - s.onHand;
                return (
                  <li
                    key={s.partId}
                    aria-label={size}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0 text-sm">
                      <b className="tabular-nums">{size}</b>{" "}
                      <span className="text-muted-foreground text-xs">
                        {intText(s.onHand)} on hand
                        {allocated > 0 ? ` (${intText(allocated)} more allocated)` : ""}
                        {s.locations.length > 0 ? ` · ${s.locations.join(", ")}` : ""} · {s.partNo}
                      </span>
                      <div className="text-xs tabular-nums">
                        <FitLine fit={s.fit} what={what} />
                      </div>
                    </div>
                    {s.fit.fits && !readOnly && (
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
            {ranked.length > MAX_ROWS && (
              <QuoteHint>
                {ranked.length - MAX_ROWS} more in{" "}
                <Link to="/stock" className="underline underline-offset-4">
                  Stock
                </Link>
                .
              </QuoteHint>
            )}
          </>
        )}
      </QuoteSection>
    </section>
  );
}
