import type { QuoteTypeId } from "../Quote.ts";
import { isFreeTooling, oneTimeKind } from "./one-time.ts";
import type { CustomInputs } from "./types/custom.ts";
import type { BaseInputs, OneTimeCharge } from "./types.ts";

/**
 * What a quote charges new tooling for. A die or plates with a price, or quoted "to be
 * confirmed", are made for the job, so the quote's "New die needed" and "New print plate
 * needed" ticks follow the charge until someone changes them (docs/quoting.md, "Plates, dies
 * and tooling").
 */
export interface ChargedTooling {
  readonly die: boolean;
  readonly plates: boolean;
}

/**
 * From a quote's one-time charges and, on a custom quote, its tooling lines however they are
 * billed: a die spread into the unit price or absorbed is still a die to make.
 */
export const chargedTooling = (
  quoteType: QuoteTypeId,
  inputs: BaseInputs,
  oneTime: ReadonlyArray<OneTimeCharge>,
): ChargedTooling => {
  const kinds = new Set<OneTimeCharge["kind"]>();
  for (const c of oneTime) if (c.toConfirm || c.amount > 0) kinds.add(c.kind);
  if (quoteType === "custom") {
    for (const t of (inputs as CustomInputs).tooling ?? []) {
      if (isFreeTooling(t.status)) continue;
      if (t.toConfirm || t.cost > 0) kinds.add(oneTimeKind(t.desc));
    }
  }
  return { die: kinds.has("die"), plates: kinds.has("plates") };
};
