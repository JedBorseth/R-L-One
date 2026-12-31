import { roundCents } from "./Money.ts";
import type { TaxCodeAttributes } from "./Reference.ts";

/** One of the taxes charged on a line: "GST", 5. */
export interface ChargedTax {
  readonly name: string;
  readonly ratePct: number;
}

/** The taxes a code charges at `ratePct`: a combined code's parts, else the code as one tax. */
export const chargedTaxes = (
  code: { readonly name: string; readonly attributes: Partial<TaxCodeAttributes> } | undefined,
  ratePct: number,
): ReadonlyArray<ChargedTax> => {
  const parts = code?.attributes.components ?? [];
  return parts.length > 0 && ratePct > 0 && code?.attributes.ratePct === ratePct
    ? parts.map(({ name, ratePct }) => ({ name, ratePct }))
    : [{ name: code?.name ?? "", ratePct }];
};

/** A line of an invoice or credit note, in cents. */
export interface TaxedLine {
  readonly taxCode: string | null;
  readonly ratePct: number;
  /** What its code charges (`chargedTaxes`). */
  readonly taxes: ReadonlyArray<ChargedTax>;
  readonly goods: number;
  /** Its tax is already settled: a deposit taken off, or the last of a credited line. */
  readonly fixedTax?: number | undefined;
  /** The most tax it can take: on a credit note, what is left to credit. */
  readonly mostTax?: number | undefined;
}

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);

/**
 * The tax of each line, in cents, so that each tax comes to its rate on the total it is charged
 * on, as QuickBooks Online works it out: GST 5% on 1,630.82 is 81.54, whatever its lines would
 * round to one by one. A line has its own tax to the cent; the cents that leaves over go to the
 * largest lines, one each.
 */
export const taxOnTotal = (lines: ReadonlyArray<TaxedLine>): ReadonlyArray<number> => {
  const groups = new Map<string, { taxes: ReadonlyArray<ChargedTax>; at: Array<number> }>();
  lines.forEach((line, i) => {
    const key = `${line.taxCode ?? ""}@${line.ratePct}`;
    const group = groups.get(key) ?? { taxes: line.taxes, at: [] };
    group.at.push(i);
    groups.set(key, group);
  });
  const on = (goods: number, ratePct: number) => roundCents((goods * ratePct) / 100);
  const goodsOf = (at: ReadonlyArray<number>) => sum(at.map((i) => lines[i]!.goods));

  const totals = [...groups.values()].map(({ taxes, at }) => {
    const goods = goodsOf(at);
    return { taxes, at, goods, tax: sum(taxes.map((t) => on(goods, t.ratePct))) };
  });
  // A tax two codes share (GST, of G and of GP) is one rate on both. The code that charges it alone
  // takes the odd cent, so the other still splits into its own taxes.
  const shared = new Map<string, { ratePct: number; groups: Array<(typeof totals)[number]> }>();
  for (const group of totals) {
    for (const tax of group.taxes) {
      const key = `${tax.name}@${tax.ratePct}`;
      const of = shared.get(key) ?? { ratePct: tax.ratePct, groups: [] };
      of.groups.push(group);
      shared.set(key, of);
    }
  }
  for (const { ratePct, groups: of } of shared.values()) {
    if (of.length < 2) continue;
    const odd = on(sum(of.map((g) => g.goods)), ratePct) - sum(of.map((g) => on(g.goods, ratePct)));
    const [takes] = of.toSorted((a, b) => a.taxes.length - b.taxes.length || b.goods - a.goods);
    takes!.tax += odd;
  }

  const result = lines.map(
    (line) =>
      line.fixedTax ??
      Math.min(on(line.goods, line.ratePct), line.mostTax ?? Number.POSITIVE_INFINITY),
  );
  for (const { at, tax } of totals) {
    let odd = tax - sum(at.map((i) => result[i]!));
    const free = at
      .filter((i) => lines[i]!.fixedTax === undefined && lines[i]!.goods > 0)
      .toSorted((a, b) => lines[b]!.goods - lines[a]!.goods);
    let placed = true;
    while (Math.abs(odd) > 0 && placed) {
      placed = false;
      for (const i of free) {
        const next = result[i]! + Math.sign(odd);
        if (next < 0 || next > (lines[i]!.mostTax ?? Number.POSITIVE_INFINITY)) continue;
        result[i] = next;
        odd -= Math.sign(odd);
        placed = true;
        if (odd === 0) break;
      }
    }
  }
  return result;
};
