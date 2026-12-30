import { intText, numOr } from "./common.ts";
import type { BaseInputs, QuoteEngine } from "./types.ts";

/**
 * Pieces per pallet on the quote types that work out no pallet (docs/quoting.md, "Pallets"):
 * laminated, sheeter, roll, kitted and custom quotes. Box and partition quotes lay their own pallet
 * out and keep its quantity there. Typed on the quote, it says how many pallets each quantity
 * takes, so what a charge per pallet comes to, and goes on the item, which pallet tickets and
 * Pallets to order count by. It does not change the unit price.
 */

/** Types whose form asks for the pieces per pallet. */
export const TYPED_PALLET_TYPES: ReadonlySet<string> = new Set([
  "lamination",
  "custom_lamination",
  "sheeter",
  "roll",
  "kitting",
  "custom",
]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Pieces per pallet as a result has it, worked out or typed; null when it says none. Reads
 * stored results tolerantly (`unknown` JSON).
 */
export const perPalletOfResult = (result: unknown): number | null => {
  if (!isRecord(result)) return null;
  const n = isRecord(result.pallet) ? result.pallet.perPallet : result.piecesPerPallet;
  return typeof n === "number" && n > 0 ? n : null;
};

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
          pallets: c.qty > 0 ? Math.ceil(c.qty / perPallet - 1e-9) : null,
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
