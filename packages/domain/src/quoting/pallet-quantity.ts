import { ceilInt, intText, isRecord, numOr } from "./common.ts";
import type { BaseInputs, QuoteEngine } from "./types.ts";

/**
 * Pieces per pallet, typed on the quote types that work out no pallet (docs/quoting.md, "Pallets").
 * It says how many pallets each quantity takes, for a charge per pallet and for the item, and does
 * not change the unit price.
 */

export const TYPED_PALLET_TYPES: ReadonlySet<string> = new Set([
  "lamination",
  "custom_lamination",
  "sheeter",
  "kitting",
  "custom",
]);

/** Worked out or typed; null when it says none. Reads stored results tolerantly. */
export const perPalletOfResult = (result: unknown): number | null => {
  if (!isRecord(result)) return null;
  const n = isRecord(result.pallet) ? result.pallet.perPallet : result.piecesPerPallet;
  return typeof n === "number" && n > 0 ? n : null;
};

export const withPiecesPerPallet = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const typed = Math.round(numOr(isRecord(raw) ? raw.piecesPerPallet : undefined, 0));
    return typed > 0 ? { ...inputs, piecesPerPallet: typed } : inputs;
  },
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const perPallet = inputs.piecesPerPallet;
    if (!perPallet) return result;
    return {
      ...result,
      columns: result.columns.map((c) => ({
        ...c,
        values: {
          ...c.values,
          pallets: c.qty > 0 ? ceilInt(c.qty / perPallet) : null,
        },
      })),
      rows: [
        ...result.rows,
        {
          key: "pallets",
          label: `Pallets (${intText(perPallet)} per pallet)`,
          fmt: "int",
          section: "Shipping",
        },
      ],
      piecesPerPallet: perPallet,
    };
  },
  toSpec: (inputs, column, ctx) => {
    const draft = engine.toSpec(inputs, column, ctx);
    return inputs.piecesPerPallet ? { ...draft, palletQty: inputs.piecesPerPallet } : draft;
  },
});
