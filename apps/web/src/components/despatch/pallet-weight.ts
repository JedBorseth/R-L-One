/** Pounds in a kilogram: a pallet type's weight is kept in kg, a BOL's weights in lb. */
export const LB_PER_KG = 2.204_622_6;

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
  types: ReadonlyArray<{
    readonly code: string;
    readonly attributes: { readonly [k: string]: unknown };
  }>,
): { readonly pallets: number; readonly palletType: string; readonly weightLb: number } | null => {
  if (pallets === undefined || pallets <= 0) return null;
  const [code, ...rest] = new Set(palletTypeCodes);
  if (code === undefined || code === null || rest.length > 0) return null;
  const kg = types.find((t) => t.code === code)?.attributes.weightKg;
  if (typeof kg !== "number" || kg <= 0) return null;
  return { pallets, palletType: code, weightLb: Math.round(pallets * kg * LB_PER_KG) };
};
