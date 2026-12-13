import type { BaseInputs, CalcResult, QuotingContext } from "@rl-one/domain/quoting";
import type { ComponentType } from "react";

/**
 * What the quote editor gives a quote type's form (docs/quoting.md, "Web"). The editor
 * owns the header, the quantity columns, the price table and saving; the form edits
 * everything else in `inputs` and calls `onChange` with a new object (never mutate).
 */
export interface QuoteFormProps<I extends BaseInputs = BaseInputs> {
  readonly inputs: I;
  readonly onChange: (next: I) => void;
  readonly ctx: QuotingContext;
  /** The last calculation of these inputs, for live hints (blank size, number up, ...). */
  readonly result: CalcResult;
  readonly readOnly: boolean;
}

/** Edits one rate table on the Quoting rates screen. `value` is merged over the defaults. */
export interface RatesEditorProps {
  readonly value: unknown;
  readonly onChange: (next: unknown) => void;
  readonly ctx: QuotingContext;
}

export interface QuoteTypeUi {
  // biome-ignore lint/suspicious/noExplicitAny: each type's form has its own inputs type.
  readonly Form: ComponentType<QuoteFormProps<any>>;
}

export type RatesEditor = ComponentType<RatesEditorProps>;
