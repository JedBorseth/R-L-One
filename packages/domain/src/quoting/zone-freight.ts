import {
  FREIGHT_SERVICES,
  type FreightBand,
  type FreightServiceLevel,
  type FreightZoneRates,
  freightZoneText,
  zoneFreight,
} from "../FreightRates.ts";
import { num, r2 } from "./common.ts";
import { perPalletOfResult } from "./pallet-quantity.ts";
import type { BaseInputs, CalcColumn, CalcResult, QuoteEngine } from "./types.ts";

/**
 * Delivery freight on any quote type from the zone rate card (docs/quoting.md, "Freight from the
 * rate card"): someone picks the zone, and each quantity's pallets give its freight and so its
 * delivered price. It never changes the unit price, and freight typed on the quote (a box quote's
 * truck, a custom quote's freight) is used in its place. The zone's rates are kept on the quote,
 * so a change to the card does not move a quote already priced.
 */
export interface QuoteZoneFreight extends FreightZoneRates {
  readonly service: FreightServiceLevel;
  /** Fuel on top of the rates, %. */
  readonly fuelPct: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const rateOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Tolerant read of a stored zone; null when there is none. */
const readZoneFreight = (raw: unknown): QuoteZoneFreight | null => {
  if (!isRecord(raw) || typeof raw.zoneCode !== "string" || raw.zoneCode === "") return null;
  const rates = (Array.isArray(raw.rates) ? raw.rates : []).filter(isRecord).map(
    (b): FreightBand => ({
      fromPallets: Math.max(1, Math.round(num(b.fromPallets))),
      standard: rateOf(b.standard),
      heavy: rateOf(b.heavy),
      rush: rateOf(b.rush),
    }),
  );
  return {
    zoneCode: raw.zoneCode,
    zoneName: typeof raw.zoneName === "string" ? raw.zoneName : "",
    ratePer: raw.ratePer === "trip" ? "trip" : "pallet",
    minimum: rateOf(raw.minimum) ?? 0,
    rates,
    service: FREIGHT_SERVICES.find((s) => s === raw.service) ?? "standard",
    fuelPct: Math.min(100, rateOf(raw.fuelPct) ?? 0),
  };
};

/** Freight somebody typed on the quote: a box quote's truck, or a custom quote's freight. */
export const typedFreight = (result: CalcResult): boolean =>
  result.oneTime.some((c) => c.kind === "freight") ||
  result.columns.some(
    (c) =>
      num(c.values.freightCost) > 0 ||
      (num(c.values.freightPc) > 0 && c.values.zoneFreight === undefined),
  );

/** `engine` with the freight of the zone picked on the quote. */
export const withZoneFreight = <I extends BaseInputs>(engine: QuoteEngine<I>): QuoteEngine<I> => ({
  ...engine,
  normalize: (raw, ctx) => {
    const inputs = engine.normalize(raw, ctx);
    const zone = readZoneFreight(isRecord(raw) ? raw.zoneFreight : undefined);
    return zone === null ? inputs : { ...inputs, zoneFreight: zone };
  },
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const zone = inputs.zoneFreight;
    if (!zone) return result;
    if (typedFreight(result)) {
      return {
        ...result,
        warnings: [
          ...result.warnings,
          `The freight typed on this quote is used, not ${freightZoneText(zone)}'s.`,
        ],
      };
    }
    const perPallet = perPalletOfResult(result) ?? inputs.piecesPerPallet ?? null;
    const reasons = new Set<string>();
    const columns = result.columns.map((col): CalcColumn => {
      if (!(col.qty > 0)) return col;
      const pallets = perPallet === null ? null : Math.ceil(col.qty / perPallet - 1e-9);
      const freight = zoneFreight(zone, zone.service, pallets, zone.fuelPct);
      if ("reason" in freight) {
        reasons.add(
          pallets === null
            ? "Enter the pieces per pallet to work out the freight."
            : freight.reason,
        );
        return col;
      }
      const freightPc = freight.amount / col.qty;
      return {
        ...col,
        values: {
          ...col.values,
          zoneFreight: r2(freight.amount),
          freightPc,
          priceFreight: col.pricePerPc + freightPc,
        },
      };
    });
    const priced = columns.some((c) => c.values.zoneFreight !== undefined);
    return {
      ...result,
      columns,
      rows: priced
        ? [
            ...result.rows,
            {
              key: "zoneFreight",
              label: `Freight, ${freightZoneText(zone)}`,
              fmt: "money",
              section: "Delivered",
              hint: "From the freight rate card. Not in the unit price.",
            },
            { key: "priceFreight", label: "Including freight", fmt: "money4" },
          ]
        : result.rows,
      warnings: [...result.warnings, ...reasons],
    };
  },
});
