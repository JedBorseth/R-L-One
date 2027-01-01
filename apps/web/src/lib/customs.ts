import type { CustomsLine, DespatchDetail } from "@rl-one/domain";

/**
 * What the screens and the printed commercial invoice say about a cross-border shipment
 * (docs/transport.md, "Cross-border").
 */

/** A blank to write in, for what nobody has recorded. */
export const TO_FILL_IN = "__________";

const names = new Intl.DisplayNames(["en"], { type: "region" });

/** "United States" for "US"; the code itself when it is not one we can name. */
export const countryName = (code: string): string => {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
};

/** Whether the BOL's commercial invoice can print: cross-border, and the user sees prices. */
export const hasCustomsPage = (d: DespatchDetail) => d.customs !== null && d.customs.total !== null;

/**
 * Whether it prints unless someone says otherwise. Not with a blind BOL: it names RL Packaging
 * and what the goods are worth, which the consignee is not to see.
 */
export const customsByDefault = (d: DespatchDetail) => hasCustomsPage(d) && !d.blind;

/**
 * What is still to fill in on the commercial invoice, and where to set it, for the BOL and its print
 * page; null when nothing.
 */
export const customsGaps = (d: DespatchDetail): string | null => {
  if (d.customs === null) return null;
  const partOf = new Map(d.lines.map((l) => [l.id, l.partNo]));
  const parts = (lines: ReadonlyArray<CustomsLine>) =>
    [...new Set(lines.map((l) => partOf.get(l.despatchLineId) ?? l.description))].join(", ");
  const noCode = d.customs.lines.filter((l) => l.hsCode === "");
  const noOrigin = d.customs.lines.filter((l) => l.originCountry === null);
  const noWeight = [
    ...(d.grossWeight === null ? ["gross"] : []),
    ...(d.netWeight === null ? ["net"] : []),
  ];
  const onItem = noCode.length > 0 || noOrigin.length > 0;
  const gaps = [
    ...(noCode.length > 0 ? [`No HS code: ${parts(noCode)}.`] : []),
    ...(noOrigin.length > 0 ? [`No country of origin: ${parts(noOrigin)}.`] : []),
    ...(onItem ? ["Set them under Customs on the item."] : []),
    ...(noWeight.length > 0
      ? [`No ${noWeight.join(" or ")} weight: set it with Correct BOL.`]
      : []),
  ];
  return gaps.length > 0 ? gaps.join(" ") : null;
};
