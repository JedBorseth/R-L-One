import type { InvoiceTax, TaxCodeAttributes } from "@rl-one/domain";

/** A tax code as the breakdown needs it. */
export interface TaxCodeInfo {
  readonly code: string;
  readonly description: string;
  readonly attributes: TaxCodeAttributes;
}

const cents = (n: number) => Math.round(n * 100);

/** One of the taxes a line's tax is made of, in dollars: "PST", 7. */
export interface TaxPart {
  readonly name: string;
  readonly value: number;
}

/** The taxes `code` charged at `ratePct`: a combined code's components, else the code itself. */
const taxesOf = (taxCode: string | null, ratePct: number, info: TaxCodeInfo | undefined) => {
  const components = info?.attributes.components ?? [];
  if (info && components.length > 0 && ratePct > 0 && info.attributes.ratePct === ratePct) {
    return components.map((c) => ({
      name: c.name,
      ratePct: c.ratePct,
      registrationNo: c.registrationNo ?? info.attributes.registrationNo ?? "",
    }));
  }
  return [
    {
      name: info?.description || taxCode || "No tax",
      ratePct,
      registrationNo: info?.attributes.registrationNo ?? "",
    },
  ];
};

/**
 * `total` cents shared out by `weights`. The last one that takes any takes the rounding, so the
 * shares add up to the total.
 */
export const shareOut = (total: number, weights: ReadonlyArray<number>): ReadonlyArray<number> => {
  const sum = weights.reduce((a, b) => a + b, 0);
  const last = weights.findLastIndex((w) => w > 0);
  let left = total;
  return weights.map((weight, i) => {
    const share =
      i === last || (last < 0 && i === weights.length - 1)
        ? left
        : sum === 0
          ? 0
          : Math.round((total * weight) / sum);
    left -= share;
    return share;
  });
};

/**
 * A line's own tax by tax: as recorded (`taxSplit`, a credit of one tax alone), else its code's
 * components by rate. Empty for a line without tax.
 */
export const lineTaxParts = (
  line: {
    readonly taxCode: string | null;
    readonly taxRatePct: number;
    readonly taxValue: number;
    readonly taxSplit: ReadonlyArray<TaxPart> | null;
  },
  codes: ReadonlyMap<string, TaxCodeInfo>,
): ReadonlyArray<TaxPart> => {
  if (line.taxSplit !== null) return line.taxSplit;
  if (line.taxValue === 0) return [];
  const taxes = taxesOf(
    line.taxCode,
    line.taxRatePct,
    line.taxCode === null ? undefined : codes.get(line.taxCode),
  );
  const shares = shareOut(
    cents(line.taxValue),
    taxes.map((t) => t.ratePct),
  );
  return taxes.map((t, i) => ({ name: t.name, value: shares[i]! / 100 }));
};

/**
 * The tax summary printed on an invoice: goods and tax grouped by the tax code and rate each
 * line was charged at. A combined code (GST + PST) whose rate still matches the line's rate
 * is split into its components, each taking its share of the tax by rate; the last
 * component takes the rounding so the parts add up to the tax charged. A line whose tax is
 * recorded by tax (`taxSplit`) adds to each as recorded. Groups keep the order of the lines they
 * first appear on. A credit of one tax alone leaves the others out.
 */
export const taxBreakdown = (
  lines: ReadonlyArray<{
    readonly taxCode: string | null;
    readonly taxRatePct: number;
    readonly goodsValue: number;
    readonly taxValue: number;
    readonly taxSplit?: ReadonlyArray<TaxPart> | null;
  }>,
  codes: ReadonlyMap<string, TaxCodeInfo>,
): ReadonlyArray<InvoiceTax> => {
  const groups = new Map<
    string,
    {
      taxCode: string | null;
      ratePct: number;
      goods: number;
      tax: number;
      /** Tax recorded by tax, in cents; not in `tax`. */
      split: Map<string, number>;
    }
  >();
  for (const line of lines) {
    const key = `${line.taxCode ?? ""}@${line.taxRatePct}`;
    const group = groups.get(key) ?? {
      taxCode: line.taxCode,
      ratePct: line.taxRatePct,
      goods: 0,
      tax: 0,
      split: new Map<string, number>(),
    };
    group.goods += cents(line.goodsValue);
    if (line.taxSplit) {
      for (const part of line.taxSplit) {
        group.split.set(part.name, (group.split.get(part.name) ?? 0) + cents(part.value));
      }
    } else {
      group.tax += cents(line.taxValue);
    }
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((g): ReadonlyArray<InvoiceTax> => {
    const info = g.taxCode === null ? undefined : codes.get(g.taxCode);
    const charged = taxesOf(g.taxCode, g.ratePct, info);
    // A tax recorded under a name the code no longer has is still shown.
    const known = new Set(charged.map((t) => t.name));
    const taxes = [
      ...charged,
      ...[...g.split.keys()]
        .filter((name) => !known.has(name))
        .map((name) => ({ name, ratePct: g.ratePct, registrationNo: "" })),
    ];
    const shares = shareOut(
      g.tax,
      taxes.map((t) => (known.has(t.name) ? t.ratePct : 0)),
    );
    const lines = taxes.map((t, i) => ({
      taxCode: g.taxCode,
      name: t.name,
      ratePct: t.ratePct,
      goodsValue: g.goods / 100,
      taxValue: (shares[i]! + (g.split.get(t.name) ?? 0)) / 100,
      registrationNo: t.registrationNo,
    }));
    return g.split.size > 0 && g.goods === 0 ? lines.filter((t) => t.taxValue !== 0) : lines;
  });
};
