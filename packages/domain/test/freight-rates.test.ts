import { describe, expect, it } from "vitest";
import { type FreightZoneRates, zoneFreight } from "../src/FreightRates.ts";

const zone: FreightZoneRates = {
  zoneCode: "ZZ1",
  zoneName: "ZZ local",
  ratePer: "pallet",
  minimum: 100,
  rates: [
    { fromPallets: 5, standard: 35, heavy: 50, rush: null },
    { fromPallets: 1, standard: 45, heavy: null, rush: 80 },
  ],
};

describe("zoneFreight", () => {
  it("takes the band the pallets are in, the minimum, and fuel on top", () => {
    expect(zoneFreight(zone, "standard", 3, 0)).toMatchObject({ amount: 135 });
    expect(zoneFreight(zone, "standard", 5, 10)).toEqual({
      amount: 192.5,
      basis: "Zone ZZ1 (ZZ local): 5 pallets at 35.00, plus 10% fuel",
    });
    expect(zoneFreight(zone, "standard", 2, 10)).toEqual({
      amount: 110,
      basis: "Zone ZZ1 (ZZ local): 2 pallets at 45.00, minimum 100.00, plus 10% fuel",
    });
  });
  it("says why there is no price rather than using another rate", () => {
    expect(zoneFreight(zone, "heavy", 2, 0)).toEqual({
      reason: "Zone ZZ1 (ZZ local) has no heavy rate for 2 pallets.",
    });
    expect(zoneFreight(zone, "standard", null, 0)).toEqual({
      reason: "Enter how many pallets it goes on.",
    });
    const many = { ...zone, rates: zone.rates.slice(0, 1) };
    expect(zoneFreight(many, "standard", 2, 0)).toEqual({
      reason: "Zone ZZ1 (ZZ local) has no rate for 2 pallets.",
    });
  });
  it("prices a trip once, and needs no pallets when its price is one for any number", () => {
    const trip: FreightZoneRates = {
      ...zone,
      ratePer: "trip",
      minimum: 0,
      rates: [{ fromPallets: 1, standard: 250, heavy: null, rush: null }],
    };
    expect(zoneFreight(trip, "standard", 9, 0)).toMatchObject({ amount: 250 });
    expect(zoneFreight(trip, "standard", null, 0)).toMatchObject({ amount: 250 });
  });
});
