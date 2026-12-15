import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { DeliveryWindow, deliveryWindowLabel, deliveryWindowRange } from "../src/Delivery.ts";

const valid = Schema.is(DeliveryWindow);

describe("delivery windows", () => {
  it("accepts any, am, pm and a forward time range", () => {
    for (const w of ["any", "am", "pm", "07:00-11:30", "00:00-23:59"]) expect(valid(w)).toBe(true);
  });

  it("refuses backwards ranges, bad times and free text", () => {
    for (const w of ["16:00-09:00", "09:00-09:00", "7:00-11:00", "24:00-25:00", "morning", ""]) {
      expect(valid(w)).toBe(false);
    }
  });

  it("gives each window its minutes and a label", () => {
    expect(deliveryWindowRange("any")).toBeNull();
    expect(deliveryWindowRange("am")).toEqual([0, 720]);
    expect(deliveryWindowRange("pm")).toEqual([720, 1020]);
    expect(deliveryWindowRange("07:00-11:30")).toEqual([420, 690]);
    expect(deliveryWindowLabel("am")).toBe("Morning");
    expect(deliveryWindowLabel("07:00-11:30")).toBe("07:00–11:30");
    expect(deliveryWindowLabel("any")).toBe("Any time");
  });
});
