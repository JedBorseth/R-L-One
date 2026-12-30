import type { QuoteSummary } from "@rl-one/domain";
import { MinusIcon, PlusIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { SubRow } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { minBreak, otherBreaks, priceCells } from "./list-prices";

/**
 * Cells the quotes list and the customer's Quotes tab share: the tick box that picks a quote to
 * print with others, and the + that opens its other prices. What is ticked and open is kept by
 * the list and read through context, so the columns stay at module scope.
 */

/**
 * The quotes ticked to print together, kept by the list (across its tabs and pages) and read
 * by the tick-box column; null when the user can't print customer copies.
 */
export interface PrintPick {
  readonly picked: ReadonlyMap<number, QuoteSummary>;
  readonly toggle: (quote: QuoteSummary, on: boolean) => void;
}

export const PrintPickContext = createContext<PrintPick | null>(null);

export function PickBox({ quote }: { readonly quote: QuoteSummary }) {
  const pick = useContext(PrintPickContext);
  if (!pick) return null;
  return (
    // The cell swallows clicks so ticking a box never opens the quote.
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside handles the keyboard.
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Checkbox
        aria-label={`Pick quote ${quote.reference} to print together`}
        checked={pick.picked.has(quote.quoteNo)}
        onCheckedChange={(v) => pick.toggle(quote, v === true)}
        className="translate-y-0.5"
      />
    </span>
  );
}

/** Which quotes are open to show all their prices, read by the + column and the title. */
export interface OpenPrices {
  readonly isOpen: (quoteNo: number) => boolean;
  readonly toggle: (quoteNo: number) => void;
  /** Staff who can't see prices see the quantities alone. */
  readonly noun: "prices" | "quantities";
  readonly minMarginPct: number;
}

export const OpenPricesContext = createContext<OpenPrices>({
  isOpen: () => false,
  toggle: () => {},
  noun: "prices",
  minMarginPct: 0,
});

/** The + or − at the start of a quote with more than one price. A button, so the row ignores it. */
export function OpenPricesButton({ quote }: { readonly quote: QuoteSummary }) {
  const { isOpen, toggle, noun } = useContext(OpenPricesContext);
  if (quote.breaks.length < 2) return null;
  const open = isOpen(quote.quoteNo);
  return (
    <Button
      variant="outline"
      size="icon"
      aria-expanded={open}
      aria-label={`All ${noun} for ${quote.reference}`}
      onClick={() => toggle(quote.quoteNo)}
      className="relative size-5 rounded-[5px] shadow-none after:absolute after:-inset-2 [&_svg]:size-3"
    >
      {open ? <MinusIcon /> : <PlusIcon />}
    </Button>
  );
}

export function MinMarginCell({ quote }: { readonly quote: QuoteSummary }) {
  return priceCells.margin(minBreak(quote), useContext(OpenPricesContext).minMarginPct);
}

/** An open quote's other prices, each on a line under it (`DataTable`'s `subRows`). */
export const otherPriceRows = (quote: QuoteSummary, minMarginPct: number): ReadonlyArray<SubRow> =>
  otherBreaks(quote).map((b) => ({
    key: b.seq,
    cells: {
      minQty: priceCells.quantity(b),
      unitPrice: priceCells.unitPrice(b),
      margin: priceCells.margin(b, minMarginPct),
      total: priceCells.total(b),
    },
  }));
