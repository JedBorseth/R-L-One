import { expect, test } from "vitest";
import { locationHelp, movedPin } from "../src/components/delivery/location-field";

const opened = {
  address: "1 ZZ Road",
  city: "Testville",
  region: "BC",
  postcode: "V1V 1V1",
  location: "49.100000, -122.600000",
};

test("an address that moves sends its old place away, unless it is kept or a new one is given", () => {
  const moved = { ...opened, city: "Othertown" };
  expect(movedPin(opened, opened)).toEqual({});
  expect(movedPin(moved, opened)).toEqual({ location: null });
  expect(movedPin({ ...moved, location: `${opened.location} ` }, opened)).toEqual({
    location: { lat: 49.1, lng: -122.6 },
  });
  expect(movedPin({ ...moved, location: "49.9, -119.5" }, opened)).toEqual({
    location: { lat: 49.9, lng: -119.5 },
  });
});

test("a short link says how to get the long one", () => {
  expect(locationHelp("https://maps.app.goo.gl/ZZzz")).toContain("short link");
  expect(locationHelp("by the bridge")).not.toContain("short link");
});
