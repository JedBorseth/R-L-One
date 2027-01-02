import { num } from "../../common.ts";
import type { CalcColumn, CalcRow } from "../../types.ts";

/**
 * What a piece's material holds besides its own board. They are in the material line, which can't
 * be worked out from the $/MSF and square feet beside it without them, so the breakdown names each.
 */
export interface MaterialParts {
  /** $ a piece; the rest likewise. */
  readonly board: number;
  readonly waste: number;
  readonly supplierSetup: number;
  readonly customSetup: number;
}

const MATERIAL = "material";

/** A part that is nothing has none. */
export const materialParts = (p: MaterialParts): Record<string, number> => ({
  ...(p.waste > 1e-9 && p.board > 0
    ? { [`${MATERIAL}Waste`]: p.waste, [`${MATERIAL}WastePct`]: (p.waste / p.board) * 100 }
    : {}),
  ...(p.supplierSetup > 0 ? { [`${MATERIAL}Setup`]: p.supplierSetup } : {}),
  ...(p.customSetup > 0 ? { [`${MATERIAL}Custom`]: p.customSetup } : {}),
});

/** A piece's parts on the laminated piece it goes in, `made` of them for each good one. */
export const carriedParts = (
  piece: CalcColumn | undefined,
  to: string,
  made: number,
): Record<string, number> =>
  Object.fromEntries(
    ["Waste", "WastePct", "Setup", "Custom"].flatMap((part) => {
      const v = num(piece?.values[`${MATERIAL}${part}`]);
      return v > 0 ? [[`${to}${part}`, part === "WastePct" ? v : v * made]] : [];
    }),
  );

/** "10%"; "10% or 20%" when a small run allows another. */
const wasteText = (columns: ReadonlyArray<CalcColumn>, from: string) =>
  [
    ...new Set(
      columns
        .map((c) => num(c.values[`${from}WastePct`]))
        .filter((pct) => pct > 0)
        .sort((a, b) => a - b)
        .map((pct) => `${Math.round(pct * 10) / 10}%`),
    ),
  ].join(" or ");

export const materialPartRows = (
  columns: ReadonlyArray<CalcColumn>,
  from: string = MATERIAL,
  /** "Outer", "Layer 2": which piece's material, for a type with more than one. */
  piece?: string,
): ReadonlyArray<CalcRow> =>
  (
    [
      ["Waste", () => `waste (${wasteText(columns, from)})`],
      ["Setup", () => "the board supplier's set-up"],
      ["Custom", () => "the custom sheet's set-up"],
    ] as const
  ).flatMap(([part, label]): ReadonlyArray<CalcRow> => {
    const key = `${from}${part}`;
    return columns.some((c) => num(c.values[key]) > 0)
      ? [
          {
            key,
            label: `${piece === undefined ? "Of that" : `${piece} — of that`}, ${label()}`,
            fmt: "money4",
          },
        ]
      : [];
  });
