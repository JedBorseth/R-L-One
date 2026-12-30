/**
 * The freight zone rate card (docs/transport.md, "The zone rate card"): what a delivery to a
 * zone costs, by its pallets and service. Pure, so the server (orders and shipments) and the
 * quoting engine (delivered prices) work freight out the same way.
 */

export const FREIGHT_SERVICES = ["standard", "heavy", "rush"] as const;
export type FreightServiceLevel = (typeof FREIGHT_SERVICES)[number];

export const FREIGHT_SERVICE_LABELS: Readonly<Record<FreightServiceLevel, string>> = {
  standard: "Standard",
  heavy: "Heavy",
  rush: "Rush",
};

/** A zone's rates from this many pallets up, CAD; null where the service is not offered. */
export interface FreightBand {
  readonly fromPallets: number;
  readonly standard: number | null;
  readonly heavy: number | null;
  readonly rush: number | null;
}

/** One zone of the rate card, with what is needed to price a delivery to it. */
export interface FreightZoneRates {
  readonly zoneCode: string;
  readonly zoneName: string;
  /** Whether a rate is for each pallet or for the whole trip. */
  readonly ratePer: "pallet" | "trip";
  /** The least a delivery costs before fuel, CAD; 0 for none. */
  readonly minimum: number;
  readonly rates: ReadonlyArray<FreightBand>;
}

export type ZoneFreightResult =
  | { readonly amount: number; readonly basis: string }
  | { readonly reason: string };

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const palletCount = (n: number) => `${n.toLocaleString("en-CA")} pallet${n === 1 ? "" : "s"}`;

/** "Zone Z1 (Local)": the zone as staff read it. */
export const freightZoneText = (zone: Pick<FreightZoneRates, "zoneCode" | "zoneName">) =>
  zone.zoneName.trim() === ""
    ? `Zone ${zone.zoneCode}`
    : `Zone ${zone.zoneCode} (${zone.zoneName})`;

/**
 * What a delivery of `pallets` to the zone costs, CAD: the rate of the band the pallets are in,
 * times the pallets or once for the trip, at least the zone's minimum, plus fuel. `pallets` null
 * when not known: a trip price that is the same for any number still answers.
 */
export const zoneFreight = (
  zone: FreightZoneRates,
  service: FreightServiceLevel,
  pallets: number | null,
  fuelPct: number,
): ZoneFreightResult => {
  const bands = [...zone.rates].sort((a, b) => a.fromPallets - b.fromPallets);
  const where = freightZoneText(zone);
  const [first] = bands;
  if (first === undefined) return { reason: `${where} has no rates.` };
  const known = pallets !== null && pallets > 0;
  const anyNumber = zone.ratePer === "trip" && bands.length === 1 && first.fromPallets === 1;
  if (!known && !anyNumber) return { reason: "Enter how many pallets it goes on." };
  const band = known ? bands.findLast((b) => b.fromPallets <= pallets) : first;
  if (band === undefined)
    return { reason: `${where} has no rate for ${palletCount(pallets ?? 0)}.` };
  const rate = band[service];
  if (rate === null) {
    return {
      reason: `${where} has no ${FREIGHT_SERVICE_LABELS[service].toLowerCase()} rate${
        known ? ` for ${palletCount(pallets)}` : ""
      }.`,
    };
  }
  const base = zone.ratePer === "pallet" ? rate * (pallets ?? 0) : rate;
  const least = base < zone.minimum;
  const amount = cents((least ? zone.minimum : base) * (1 + fuelPct / 100));
  const priced =
    zone.ratePer === "pallet"
      ? `${palletCount(pallets ?? 0)} at ${rate.toFixed(2)}`
      : `${rate.toFixed(2)} a trip${known ? ` for ${palletCount(pallets)}` : ""}`;
  return {
    amount,
    basis: [
      `${where}${service === "standard" ? "" : `, ${FREIGHT_SERVICE_LABELS[service].toLowerCase()}`}: ${priced}`,
      ...(least ? [`minimum ${zone.minimum.toFixed(2)}`] : []),
      ...(fuelPct > 0 ? [`plus ${fuelPct}% fuel`] : []),
    ].join(", "),
  };
};

/** How a city is matched: letters only, any case ("St. Catharines" is "ST CATHARINES"). */
export const normaliseCity = (city: string) => city.toUpperCase().replace(/[^\p{L}]/gu, "");
