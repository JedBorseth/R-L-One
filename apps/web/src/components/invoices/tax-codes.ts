import type { ReferenceCode } from "@rl-one/domain";
import { formatNumber } from "@/lib/format";

/**
 * A tax code's rate, or null when it has none: a code imported from OrderlineBOX can arrive
 * without one, and an invoice under it can't be issued until accounting sets it.
 */
export const taxCodeRate = (
  codes: ReadonlyArray<ReferenceCode>,
  code: string | null,
): number | null => {
  if (code === null) return null;
  const rate = codes.find((c) => c.code === code)?.attributes.ratePct;
  return typeof rate === "number" ? rate : null;
};

/**
 * How a tax code reads in a picker: "G · GST 5%" from its description, "X · 5%" when it has
 * none, and "3 · no rate set" for a code with no rate, so it never passes for 0%.
 */
export const taxCodeLabel = (codes: ReadonlyArray<ReferenceCode>, code: string): string => {
  const description = codes.find((c) => c.code === code)?.description.trim() ?? "";
  const named = description !== "" && description !== code ? description : null;
  const rate = taxCodeRate(codes, code);
  if (rate === null) return named ? `${code} · ${named} (no rate set)` : `${code} · no rate set`;
  return named ? `${code} · ${named}` : `${code} · ${formatNumber(rate)}%`;
};
