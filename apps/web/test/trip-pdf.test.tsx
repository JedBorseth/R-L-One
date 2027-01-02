import { describe, expect, it } from "vitest";
import type { TripPdf } from "@/components/trips/pdf/trip-pdf-doc";
import { tripPdfFile, tripsPdfFile } from "@/components/trips/pdf/trip-pdf-file";
import { collectionTrip, longTrip, shortTrip } from "../scripts/pdf/trip-fixtures.ts";
import { setUpPdfTests } from "./support/pdf.ts";

/**
 * Trip, pick, drop and collection sheets are floor paperwork: one page, always. The HTML sheets
 * they replaced were laid out taller than the page and spilled onto a second (or left it
 * blank); a long trip now closes up and shrinks instead.
 */

setUpPdfTests();

const sheets: ReadonlyArray<readonly [string, TripPdf, "full" | "shrunk"]> = [
  ["a short trip's pick list", { kind: "pick", sheet: shortTrip }, "full"],
  ["a short trip's drop list", { kind: "drop", sheet: shortTrip }, "full"],
  ["a long trip's pick list", { kind: "pick", sheet: longTrip }, "shrunk"],
  ["a long trip's drop list", { kind: "drop", sheet: longTrip }, "shrunk"],
  ["a collection sheet", { kind: "collection", trip: collectionTrip }, "full"],
];

describe("trip sheets", () => {
  it.each(sheets)("prints %s on one page", async (_, doc, size) => {
    const file = await tripPdfFile(doc);
    expect(file.pageCount).toBe(1);
    if (size === "full") expect(file.fit).toMatchObject({ scale: 1, tight: false });
    else {
      expect(file.fit.tight).toBe(true);
      expect(file.fit.scale).toBeLessThan(1);
      expect(file.fit.scale).toBeGreaterThan(0.5);
    }
  });

  it("prints a day's trips in one PDF, a page each, a long one included", async () => {
    const file = await tripsPdfFile("ZZ day", [
      { kind: "pick", sheet: shortTrip },
      { kind: "pick", sheet: longTrip },
      { kind: "pick", sheet: shortTrip },
    ]);
    expect(file.pageCount).toBe(3);
  });
});
