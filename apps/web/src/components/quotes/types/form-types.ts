import type { BaseInputs, CalcResult, QuotingContext } from "@rl-one/domain/quoting";
import type { ComponentType } from "react";

/**
 * What the quote editor gives a quote type's form (docs/quoting.md, "Web"). The editor
 * owns the job's header, the quantities and prices, and saving; the form edits
 * everything else in `inputs` and calls `onChange` with a new object (never mutate).
 */
export interface QuoteFormProps<I extends BaseInputs = BaseInputs> {
  readonly inputs: I;
  readonly onChange: (next: I) => void;
  readonly ctx: QuotingContext;
  /** The last calculation of these inputs, for live hints (blank size, number up, ...). */
  readonly result: CalcResult;
  readonly readOnly: boolean;
  /** Whose quote it is, for a form that picks their items; left out where there is no quote. */
  readonly customerCode?: string | null;
}

/** Edits one rate table on the Quoting rates screen. `value` is merged over the defaults. */
export interface RatesEditorProps {
  readonly value: unknown;
  readonly onChange: (next: unknown) => void;
  readonly ctx: QuotingContext;
}

/** The pieces of a quote type's screen, each editing the same `inputs`. */
export interface QuoteTypeUi {
  // biome-ignore-start lint/suspicious/noExplicitAny: each type's form has its own inputs type.
  /** Everything about the job but its customer, prices and shipping: the Quote tab's sections. */
  readonly Form: ComponentType<QuoteFormProps<any>>;
  /** The margin for all breaks, under the rows of "Quantities and prices". */
  readonly Pricing: ComponentType<QuoteFormProps<any>>;
  /** Truck freight and pallets, for the types that work them out. */
  readonly Shipping?: ComponentType<QuoteFormProps<any>>;
  /** Stock sheets on hand, on Board and costing, for the types cut from sheets. */
  readonly StockSheets?: ComponentType<QuoteFormProps<any>>;
  // biome-ignore-end lint/suspicious/noExplicitAny: each type's form has its own inputs type.
}

export type RatesEditor = ComponentType<RatesEditorProps>;
