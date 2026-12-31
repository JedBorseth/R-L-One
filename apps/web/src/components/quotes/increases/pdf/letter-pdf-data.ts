import type { CompanySettings, PriceIncreaseLetter } from "@rl-one/domain";

/** What a run of price increase letters prints. Pure data: no React, no RPC. */
export interface LettersPdfInput {
  /** One letter per customer, each on a page of its own. */
  readonly letters: ReadonlyArray<PriceIncreaseLetter>;
  /** Who signs: the user printing. */
  readonly signedBy: string;
  /** The date the letters are dated (ISO; today when printed). */
  readonly printedOn: string;
  /** Setup › Company, for the letterhead; null prints the logo alone. */
  readonly company: CompanySettings | null;
}
