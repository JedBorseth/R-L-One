import { describe, expect, it } from "vitest";
import { addressMoved, mapsRouteUrls, mapsStopUrl, parseLocation, straightKm } from "../src/Geo.ts";

describe("addressMoved", () => {
  const from = {
    addressLines: ["1 ZZ Road", ""],
    city: "Testville",
    region: "BC",
    postcode: "V1V 1V1",
  };

  it("is another street, town, province or postcode", () => {
    for (const change of [
      { addressLines: ["2 ZZ Road"] },
      { city: "Othertown" },
      { region: "AB" },
      { postcode: "V2V 2V2" },
    ])
      expect(addressMoved(from, { ...from, ...change })).toBe(true);
  });

  it("is not the same address written another way", () => {
    expect(addressMoved(from, { ...from, addressLines: ["1 ZZ ROAD,"], postcode: "v1v1v1" })).toBe(
      false,
    );
  });
});

describe("parseLocation", () => {
  it("reads plain pairs, either way round", () => {
    expect(parseLocation("49.0523, -122.3787")).toEqual({ lat: 49.0523, lng: -122.3787 });
    expect(parseLocation("-122.3787, 49.0523")).toEqual({ lat: 49.0523, lng: -122.3787 });
  });

  it("prefers a place link's pin to the map's centre", () => {
    expect(
      parseLocation(
        "https://www.google.com/maps/place/ZZ/@49.1,-122.5,17z/data=!3m1!4b1!3d49.0523!4d-122.3787",
      ),
    ).toEqual({ lat: 49.0523, lng: -122.3787 });
    expect(parseLocation("https://www.google.com/maps/@49.1,-122.5,15z")).toEqual({
      lat: 49.1,
      lng: -122.5,
    });
    expect(parseLocation("https://maps.google.com/?q=49.2,-122.9")).toEqual({
      lat: 49.2,
      lng: -122.9,
    });
  });

  it("reads degrees, minutes and seconds", () => {
    const p = parseLocation(`49°03'08.3"N 122°22'43.3"W`);
    expect(p?.lat).toBeCloseTo(49.0523, 3);
    expect(p?.lng).toBeCloseTo(-122.3787, 3);
  });

  it("finds nothing in a short link or plain text", () => {
    expect(parseLocation("https://maps.app.goo.gl/ZZabc")).toBeNull();
    expect(parseLocation("1 ZZ Road")).toBeNull();
    expect(parseLocation("0, 0")).toBeNull();
  });
});

describe("maps links", () => {
  const p = (i: number) => ({ lat: 49 + i / 100, lng: -122 });

  it("gives one stop directions from where the phone is", () => {
    expect(mapsStopUrl(p(0))).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=49.000000,-122.000000&travelmode=driving",
    );
    expect(mapsStopUrl("1 ZZ Road, Testville")).toContain(
      "destination=1%20ZZ%20Road%2C%20Testville",
    );
  });

  it("splits a long trip into legs of nine waypoints that share their ends", () => {
    const urls = mapsRouteUrls(Array.from({ length: 15 }, (_, i) => p(i)));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("origin=49.000000");
    expect(urls[0]).toContain("destination=49.100000");
    expect(urls[0]!.split("%7C")).toHaveLength(9);
    expect(urls[1]).toContain("origin=49.100000");
    expect(urls[1]).toContain("destination=49.140000");
  });

  it("measures straight-line km", () => {
    expect(straightKm({ lat: 49, lng: -122 }, { lat: 50, lng: -122 })).toBeCloseTo(111.2, 0);
  });
});
