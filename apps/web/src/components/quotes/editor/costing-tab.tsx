import type { BoardSpec, Quote } from "@rl-one/domain";
import {
  type BaseInputs,
  oversWordOf,
  type QuoteRun,
  type QuotingContext,
  quoteBoards,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
import { Panel } from "@/components/app/page";
import { PriceTable } from "../price-table";
import { BoardPrices } from "./board-prices";
import { SheetsToOrder, SummaryFacts, Warnings } from "./result-panels";

/**
 * Board and costing: every cost behind each price, what is ordered from the board supplier,
 * the stock sheets on hand and every supplier's prices. Cost workings need `costs.view`,
 * margins `margins.view`, and supplier prices `costs.view` and `prices.view`.
 */
export function CostingTab({
  quote,
  run,
  ctx,
  overrides,
  unsent,
  unit,
  showPrices,
  showCosts,
  showMargins,
  showBoardPrices,
  readOnly,
  stockSheets,
  rollNeeds,
  onBoardChange,
}: {
  readonly quote: Quote;
  readonly run: QuoteRun;
  readonly ctx: QuotingContext;
  readonly overrides: Readonly<Record<string, number>>;
  readonly unsent: ReadonlyArray<string>;
  readonly unit: string;
  readonly showPrices: boolean;
  readonly showCosts: boolean;
  readonly showMargins: boolean;
  readonly showBoardPrices: boolean;
  readonly readOnly: boolean;
  /** The quote type's stock sheets on hand. */
  readonly stockSheets: ReactNode;
  /** The rolls to order for a won chipboard partition. */
  readonly rollNeeds: ReactNode;
  /** One of the quote's boards changed, by its key in `quoteBoards`. */
  readonly onBoardChange: (key: string, board: BoardSpec) => void;
}) {
  const { result } = run;
  // A Custom quote adds the order up; its rows say so where one is per unit.
  const forTheOrder = quote.quoteType === "custom";
  const boards = useMemo(
    () => quoteBoards(quote.quoteType, run.inputs as BaseInputs),
    [quote.quoteType, run.inputs],
  );
  const sheets = result.columns.some((c) => c.orderSheets.length > 0);
  return (
    <>
      <Panel
        title="Cost breakdown"
        description={`CAD ${
          forTheOrder ? "for the whole order" : `per ${unit === "boxes" ? "box" : "piece"}`
        }; set quantities, margins and prices on the Quote tab`}
        contentClassName="space-y-4"
      >
        <Warnings warnings={result.warnings} />
        {showCosts && <SummaryFacts summary={result.summary} />}
        {showPrices ? (
          <PriceTable
            result={result}
            overrides={overrides}
            unsent={unsent}
            minMarginPct={ctx.settings.approval.minMarginPct}
            unit={unit}
            showCosts={showCosts}
            showMargins={showMargins}
            {...(forTheOrder ? { heading: "CAD, whole order" } : {})}
          />
        ) : (
          <p className="text-muted-foreground text-sm">Prices are not shown for your role.</p>
        )}
      </Panel>
      {rollNeeds}
      {sheets && (
        <Panel
          title="Sheets to order"
          description="From the board supplier, with overs; for the order, never on the quote"
        >
          <SheetsToOrder
            columns={result.columns}
            overs={oversWordOf(quote.quoteType, run.inputs)}
          />
        </Panel>
      )}
      {stockSheets}
      {showBoardPrices &&
        boards.map((b) => (
          <BoardPrices
            key={b.key}
            quoteBoard={b}
            result={result}
            ctx={ctx}
            unit={unit}
            readOnly={readOnly}
            onBoardChange={(board) => onBoardChange(b.key, board)}
          />
        ))}
    </>
  );
}
