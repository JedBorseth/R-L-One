import { numOr } from "./common.ts";
import type { BaseInputs, QuoteEngine } from "./types.ts";

/**
 * Pieces per pallet on the quote types that work out no pallet (docs/quoting.md, "Pallets"):
 * laminated, sheeter, kitted and custom quotes. Box and partition quotes lay their own pallet
 * out and keep its quantity there. Typed on the quote, it goes on the item, which pallet
 * tickets and Pallets to order count by. It does not change the price.
 */

/** Types whose form asks for the pieces per pallet. */
export const TYPED_PALLET_TYPES: ReadonlySet<string> = new Set([
  "lamination",
  "custom_lamination",
  "sheeter",
  "kitting",
  "custom",
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `engine` with the pieces per pallet a person types. */
export const withPiecesPerPallet = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const typed = Math.round(numOr(isRecord(raw) ? raw.piecesPerPallet : undefined, 0));
    return typed > 0 ? { ...inputs, piecesPerPallet: typed } : inputs;
  },
  toSpec: (inputs, column, ctx) => {
    const draft = engine.toSpec(inputs, column, ctx);
    return inputs.piecesPerPallet ? { ...draft, palletQty: inputs.piecesPerPallet } : draft;
  },
});
