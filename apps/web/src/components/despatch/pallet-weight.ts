import { type DespatchableLine, LB_PER_KG } from "@rl-one/domain";

type PalletTypes = ReadonlyArray<{
  readonly code: string;
  readonly attributes: { readonly [k: string]: unknown };
}>;

/** What one empty pallet of a type weighs, lb; null when it is not on file. */
const emptyPalletLb = (types: PalletTypes, code: string | null): number | null => {
  const kg = types.find((t) => t.code === code)?.attributes.weightKg;
  return typeof kg === "number" && kg > 0 ? kg * LB_PER_KG : null;
};

/**
 * How many pallets a BOL goes on, as far as the dialog knows: the count typed, else the pallet
 * breakdown's, else the lines' own counts. Undefined when none is given, or only some lines':
 * the server counts the stock pallets of a line left blank.
 */
export const despatchPalletCount = (
  palletCount: number | undefined,
  groups: ReadonlyArray<{ readonly pallets: number | undefined }>,
  linePallets: ReadonlyArray<number | undefined>,
): number | undefined => {
  if (palletCount !== undefined && !Number.isNaN(palletCount)) return palletCount;
  const grouped = groups.filter((g) => (g.pallets ?? 0) > 0);
  if (grouped.length > 0) return grouped.reduce((n, g) => n + (g.pallets ?? 0), 0);
  const lines = linePallets.filter((n): n is number => n !== undefined && !Number.isNaN(n));
  return lines.length > 0 && lines.length === linePallets.length
    ? lines.reduce((n, p) => n + p, 0)
    : undefined;
};

/**
 * What the BOL's empty pallets weigh, to show beside its gross weight: only when every line's
 * item names the same pallet type, that type has a weight, and the pallet count is known.
 */
export const palletWeightHint = (
  pallets: number | undefined,
  palletTypeCodes: ReadonlyArray<string | null>,
  types: PalletTypes,
): { readonly pallets: number; readonly palletType: string; readonly weightLb: number } | null => {
  if (pallets === undefined || pallets <= 0) return null;
  const [code, ...rest] = new Set(palletTypeCodes);
  if (code === undefined || code === null || rest.length > 0) return null;
  const each = emptyPalletLb(types, code);
  return each === null ? null : { pallets, palletType: code, weightLb: Math.round(pallets * each) };
};

/**
 * What a BOL should weigh, lb, to start its gross weight with: each line's quantity at its item's
 * weight, and the empty pallets whose type has one. With the pallet count known they count when
 * every line is on one type; without it, each line takes its quantity over its item's pallet
 * quantity, at least one. Null when a line's weight is not known: part of a load is worse than none.
 */
export const grossWeightEstimate = (
  lines: ReadonlyArray<{
    readonly quantity: number;
    readonly unitWeightLb: number | null;
    readonly piecesPerPallet: number | null;
    readonly palletTypeCode: string | null;
  }>,
  pallets: number | undefined,
  types: PalletTypes,
): number | null => {
  let goods = 0;
  let empties = 0;
  for (const line of lines) {
    if (line.unitWeightLb === null || !(line.quantity > 0)) return null;
    goods += line.quantity * line.unitWeightLb;
    empties +=
      Math.max(line.piecesPerPallet ? Math.ceil(line.quantity / line.piecesPerPallet) : 1, 1) *
      (emptyPalletLb(types, line.palletTypeCode) ?? 0);
  }
  if (pallets !== undefined)
    empties =
      new Set(lines.map((l) => l.palletTypeCode)).size === 1
        ? pallets * (emptyPalletLb(types, lines[0]!.palletTypeCode) ?? 0)
        : 0;
  return lines.length === 0 ? null : Math.max(Math.round(goods + empties), 1);
};

/**
 * Why a BOL's gross weight has no estimate, naming the boards and items to put right; null when
 * every line's item has a weight.
 */
export const noWeightReason = (
  lines: ReadonlyArray<Pick<DespatchableLine, "partNo" | "noWeight" | "board">>,
): string | null => {
  const items = (why: DespatchableLine["noWeight"]) => [
    ...new Set(lines.filter((l) => l.noWeight === why).map((l) => l.partNo)),
  ];
  const boards = [
    ...new Set(
      lines.filter((l) => l.noWeight === "board_weight").map((l) => l.board ?? `of ${l.partNo}`),
    ),
  ];
  const reasons = [
    boards.length > 0 && `Board ${boards.join(", ")} has no weight on file (Setup > Board grades).`,
    items("no_board").length > 0 && `${items("no_board").join(", ")}: no board on the item.`,
    items("no_size").length > 0 && `${items("no_size").join(", ")}: no blank size on the item.`,
    items("laminated").length > 0 && `${items("laminated").join(", ")}: laminated.`,
  ].filter(Boolean);
  return reasons.length === 0 ? null : `No estimate. ${reasons.join(" ")}`;
};
