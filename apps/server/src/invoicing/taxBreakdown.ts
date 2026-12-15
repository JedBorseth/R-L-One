import type { InvoiceTax, TaxCodeAttributes } from "@rl-one/domain";

/** A tax code as the breakdown needs it. */
export interface TaxCodeInfo {
  readonly code: string;
  readonly description: string;
  readonly attributes: TaxCodeAttributes;
}

const cents = (n: number) => Math.round(n * 100);

/**
 * The tax summary printed on an invoice: goods and tax grouped by the tax code and rate each
 * line was charged at. A combined code (GST + PST) whose rate still matches the line's rate
 * is split into its components, each taking its share of the tax by rate; the last
 * component takes the rounding so the parts add up to the tax charged. Groups keep the order
 * of the lines they first appear on.
 */
export const taxBreakdown = (
  lines: ReadonlyArray<{
    readonly taxCode: string | null;
    readonly taxRatePct: number;
    readonly goodsValue: number;
    readonly taxValue: number;
  }>,
  codes: ReadonlyMap<string, TaxCodeInfo>,
): ReadonlyArray<InvoiceTax> => {
  const groups = new Map<
    string,
    { taxCode: string | null; ratePct: number; goods: number; tax: number }
  >();
  for (const line of lines) {
    const key = `${line.taxCode ?? ""}@${line.taxRatePct}`;
    const group = groups.get(key) ?? {
      taxCode: line.taxCode,
      ratePct: line.taxRatePct,
      goods: 0,
      tax: 0,
    };
    group.goods += cents(line.goodsValue);
    group.tax += cents(line.taxValue);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((g): ReadonlyArray<InvoiceTax> => {
    const info = g.taxCode === null ? undefined : codes.get(g.taxCode);
    const components = info?.attributes.components ?? [];
    const goodsValue = g.goods / 100;
    if (info && components.length > 0 && g.ratePct > 0 && info.attributes.ratePct === g.ratePct) {
      let left = g.tax;
      return components.map((c, i) => {
        const share =
          i === components.length - 1 ? left : Math.round((g.tax * c.ratePct) / g.ratePct);
        left -= share;
        return {
          taxCode: g.taxCode,
          name: c.name,
          ratePct: c.ratePct,
          goodsValue,
          taxValue: share / 100,
          registrationNo: c.registrationNo ?? info.attributes.registrationNo ?? "",
        };
      });
    }
    return [
      {
        taxCode: g.taxCode,
        name: info?.description || g.taxCode || "No tax",
        ratePct: g.ratePct,
        goodsValue,
        taxValue: g.tax / 100,
        registrationNo: info?.attributes.registrationNo ?? "",
      },
    ];
  });
};
