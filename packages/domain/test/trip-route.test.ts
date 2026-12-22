import { describe, expect, it } from "vitest";
import { addressText, type RouteStop, routeLinks, tripRoute } from "../src/Trip.ts";

const plant = { lat: 49, lng: -122 };
const address = (city: string) => ({
  name: `ZZ ${city}`,
  lines: [`1 ZZ Road`],
  city,
  region: "BC",
  postcode: "V0V 0V0",
  country: "CA",
  phone: "",
});
const line = (city: string) => ({
  salesOrderLineId: 1,
  orderNo: 1,
  lineNo: 1,
  customerCode: "ZZC",
  customerName: "ZZ Co",
  customerPo: "",
  deliverTo: address(city),
  partNo: "ZZP",
  description: "",
  dueOn: "2040-01-02",
  quantity: 100,
  pallets: 1,
  worksOrderNo: null,
  restrictions: [],
  location: null,
});

describe("trip routes for Google Maps (Trello card 82)", () => {
  it("writes an address as one line", () => {
    expect(addressText(address("Zedtown"))).toBe("1 ZZ Road, Zedtown BC V0V 0V0");
    expect(addressText({ ...address("Zedtown"), country: "US" })).toContain(", US");
  });

  it("calls at a planned trip's order lines, not only the plant", () => {
    // A trip planned on the delivery board: order lines on it, no BOLs yet.
    const stops = tripRoute({
      stops: [],
      lines: [line("Ayeville"), line("Beeburg")] as never,
      pickups: [],
    });
    expect(stops.map((s) => s.name)).toEqual(["ZZ Ayeville", "ZZ Beeburg"]);
    const { urls, skipped } = routeLinks(plant, stops);
    expect(skipped).toEqual([]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("origin=49.000000,-122.000000");
    expect(urls[0]).toContain("destination=49.000000,-122.000000");
    expect(urls[0]).toContain(`waypoints=${encodeURIComponent("1 ZZ Road, Ayeville BC V0V 0V0")}`);
    expect(urls[0]).toContain(encodeURIComponent("1 ZZ Road, Beeburg BC V0V 0V0"));
  });

  it("skips stops with no address, by name, and calls once at a place visited twice in a row", () => {
    const stops: Array<RouteStop> = [
      { name: "ZZ One", location: { lat: 49.1, lng: -122.1 }, address: "" },
      { name: "ZZ One again", location: { lat: 49.1, lng: -122.1 }, address: "" },
      { name: "ZZ Nowhere", location: null, address: "" },
    ];
    const { urls, skipped } = routeLinks(plant, stops, false);
    expect(skipped).toEqual(["ZZ Nowhere"]);
    expect(urls[0]).toContain("destination=49.100000,-122.100000");
    expect(urls[0]).not.toContain("waypoints");
    // Nothing to go to: no link at all.
    expect(routeLinks(plant, [stops[2]!]).urls).toEqual([]);
  });

  it("starts at the first stop when the plant is not on the map", () => {
    const { urls } = routeLinks(null, [
      { name: "ZZ A", location: null, address: "ZZ A Street" },
      { name: "ZZ B", location: null, address: "ZZ B Street" },
    ]);
    expect(urls[0]).toContain(`origin=${encodeURIComponent("ZZ A Street")}`);
  });
});
