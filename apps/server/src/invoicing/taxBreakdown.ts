import { type InvoiceTax, roundCents, type TaxCodeAttributes } from "@rl-one/domain";

export interface TaxCodeInfo {
  readonly code: string;
  readonly description: string;
  readonly attributes: TaxCodeAttributes;
}

const cents = (n: number) => Math.round(n * 100);

/** In dollars: "PST", 7. */
export interface TaxPart {
  readonly name: string;
  readonly value: number;
}

/** A combined code's components, else the code itself. */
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

/** `total` cents by `weights`; the last that takes any takes the rounding. */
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
 * As recorded (`taxSplit`, a credit of one tax alone), else the code's components by rate. Empty
 * for a line without tax.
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

/** In cents, a share for each of its taxes. */
interface CodeShares {
  readonly goods: number;
  readonly taxes: ReadonlyArray<{ readonly name: string; readonly ratePct: number }>;
  readonly shares: Array<number>;
}

/**
 * Moves the odd cents between the taxes of combined codes so that a tax several share (GST, of GST
 * + PST and of GST + QST) comes to its rate on all it was charged on. What each code charged stays
 * the same. Only for tax worked out on the total (`taxOnTotal`): any other leaves a different sum,
 * and keeps its split by rate.
 */
const settleShared = (codes: ReadonlyArray<CodeShares>) => {
  const keyOf = (t: { readonly name: string; readonly ratePct: number }) =>
    `${t.name}@${t.ratePct}`;
  const charged = new Map<string, { ratePct: number; goods: number; tax: number }>();
  for (const code of codes) {
    code.taxes.forEach((t, i) => {
      const sum = charged.get(keyOf(t)) ?? { ratePct: t.ratePct, goods: 0, tax: 0 };
      sum.goods += code.goods;
      sum.tax += code.shares[i]!;
      charged.set(keyOf(t), sum);
    });
  }
  /** In cents; negative when under. */
  const over = new Map(
    [...charged].map(([key, t]) => [key, t.tax - roundCents((t.goods * t.ratePct) / 100)]),
  );
  if ([...over.values()].reduce((a, b) => a + b, 0) !== 0) return;
  const largestFirst = codes.toSorted((a, b) => b.goods - a.goods);
  for (;;) {
    const from = [...over].find(([, cents]) => cents > 0)?.[0];
    if (from === undefined) return;
    // The way to a tax that is under, from code to code: each step moves a cent within one code.
    const cameBy = new Map<string, { from: string; code: CodeShares; out: number; in: number }>();
    const queue = [from];
    let under: string | undefined;
    for (let key = queue.shift(); key !== undefined && under === undefined; key = queue.shift()) {
      for (const code of largestFirst) {
        const out = code.taxes.findIndex((t) => keyOf(t) === key);
        if (out < 0 || code.shares[out]! <= 0) continue;
        code.taxes.forEach((t, i) => {
          const to = keyOf(t);
          if (to === from || cameBy.has(to)) return;
          cameBy.set(to, { from: key!, code, out, in: i });
          queue.push(to);
          if (over.get(to)! < 0) under ??= to;
        });
      }
    }
    if (under === undefined) return;
    over.set(from, over.get(from)! - 1);
    over.set(under, over.get(under)! + 1);
    for (let at = under; at !== from; ) {
      const step = cameBy.get(at)!;
      step.code.shares[step.out]! -= 1;
      step.code.shares[step.in]! += 1;
      at = step.from;
    }
  }
};

/**
 * The tax summary an invoice prints: by tax code and rate, in the order of the lines. A combined
 * code still at the line's rate is split into its components, and a tax several codes share still
 * comes to its rate (`settleShared`). A line with its tax recorded by tax adds to each as recorded;
 * a credit of one tax alone leaves the others out.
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
  const split = [...groups.values()].map((g) => {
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
    const shares = [
      ...shareOut(
        g.tax,
        taxes.map((t) => (known.has(t.name) ? t.ratePct : 0)),
      ),
    ];
    return { g, goods: g.goods, taxes, shares };
  });
  if (split.every(({ g }) => g.split.size === 0)) settleShared(split);
  return split.flatMap(({ g, taxes, shares }): ReadonlyArray<InvoiceTax> => {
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

/**
 * Each tax on the goods it comes to at its rate: once a credit has taken tax alone, later ones take
 * a share of what is left, and "GST 5% on 180.00" is what 9.00 is, not on the 300.00 credited. For
 * the printed document only: a tax return counts all the goods.
 */
export const printedBases = (
  taxes: ReadonlyArray<InvoiceTax>,
  /** Lines on the document: each can round its tax by a cent. */
  lineCount: number,
): ReadonlyArray<InvoiceTax> =>
  taxes.map((tax) => {
    if (!tax.goodsValue || tax.taxValue === null || tax.ratePct <= 0) return tax;
    const due = roundCents((cents(tax.goodsValue) * tax.ratePct) / 100);
    if (Math.abs(due - cents(tax.taxValue)) <= lineCount) return tax;
    return { ...tax, goodsValue: Math.round((cents(tax.taxValue) * 100) / tax.ratePct) / 100 };
  });
