import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notSaved, saveName } from "../src/lib/save-names.ts";

const src = join(import.meta.dirname, "../src");
/** Every save the web app can send. */
const saves = [
  ...new Set(
    readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) =>
        [...readFileSync(join(src, file), "utf8").matchAll(/\.mutation\(\s*"(\w+)"/g)].map(
          (found) => found[1] ?? "",
        ),
      ),
  ),
];

const refused = (tag: string, sent: unknown, page = "") =>
  notSaved(saveName(tag, sent, page), true);

describe("what a refused save is called once its screen is gone", () => {
  it("names the record and what was not done to it", () => {
    expect(refused("cancelSalesOrder", { orderNo: 300580 })).toBe("Order 300580 was not cancelled");
    expect(refused("cancelDespatch", { despatchNo: 41 })).toBe("BOL 41 was not cancelled");
    expect(refused("setSpecQtyBreaks", { specNo: "ZZ-1" })).toBe(
      "Quantity breaks on item ZZ-1 were not saved",
    );
    expect(refused("updateOrderLine", { id: 7 }, "Order 300580")).toBe(
      "Order line (Order 300580) was not saved",
    );
    expect(notSaved(saveName("cancelSalesOrder", { orderNo: 300580 }, ""), false)).toBe(
      "Order 300580 may not have been cancelled",
    );
  });

  it("says none of them in a word staff don't use", () => {
    expect(saves.length).toBeGreaterThan(400);
    const odd = saves
      .map((tag) => `${tag}: ${refused(tag, { id: 1 })}`)
      .filter((said) => /: .*\b(?:despatch|specs?|works order|sales order|crm|qty)\b/i.test(said));
    expect(odd).toEqual([]);
  });
});
