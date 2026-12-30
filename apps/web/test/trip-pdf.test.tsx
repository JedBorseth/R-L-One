import { beforeAll, describe, expect, it, vi } from "vitest";
import type { TripPdf } from "@/components/trips/pdf/trip-pdf-doc";
import { tripPdfFile } from "@/components/trips/pdf/trip-pdf-file";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { collectionTrip, longTrip, shortTrip } from "../scripts/pdf/trip-fixtures.ts";

// PDF renders (and fits that render several times) outlast vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

/**
 * Trip, pick, drop and collection sheets are floor paperwork: one page, always. The HTML sheets
 * they replaced were laid out taller than the page and spilled onto a second (or left it
 * blank); a long trip now closes up and shrinks instead.
 */

beforeAll(() => {
  registerNodePdfFonts();
});

const sheets: ReadonlyArray<readonly [string, TripPdf, "full" | "shrunk"]> = [
  ["a short trip's pick list", { kind: "pick", sheet: shortTrip }, "full"],
  ["a short trip's drop list", { kind: "drop", sheet: shortTrip }, "full"],
  ["a long trip's pick list", { kind: "pick", sheet: longTrip }, "shrunk"],
  ["a long trip's drop list", { kind: "drop", sheet: longTrip }, "shrunk"],
  ["a collection sheet", { kind: "collection", trip: collectionTrip }, "full"],
  [
    "one supplier's collection sheet",
    { kind: "collection", trip: collectionTrip, supplierCode: "ZZSUP1" },
    "full",
  ],
];

describe("trip sheets", () => {
  it.each(sheets)(
    "prints %s on one page",
    async (_, doc, size) => {
      const file = await tripPdfFile(doc);
      expect(file.pageCount).toBe(1);
      if (size === "full") expect(file.fit).toMatchObject({ scale: 1, tight: false });
      else {
        expect(file.fit.tight).toBe(true);
        expect(file.fit.scale).toBeLessThan(1);
        expect(file.fit.scale).toBeGreaterThan(0.5);
      }
    },
    30_000,
  );
});
