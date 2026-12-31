import { describe, expect, it } from "vitest";
import { blankItem, itemsToSend } from "../src/components/purchasing/supplier-request-items.tsx";

const send = (quantities: string) => {
  const result = itemsToSend([{ ...blankItem(), description: "ZZ insert", quantities }]);
  return "error" in result ? result.error : result.items[0]!.breaks.map((b) => b.quantity);
};

describe("itemsToSend", () => {
  it("reads thousands commas as part of a number", () => {
    expect(send("1,000, 5,000")).toEqual([1000, 5000]);
    expect(send("1000, 5000, 10000")).toEqual([1000, 5000, 10000]);
    expect(send("500/750")).toEqual([500, 750]);
  });

  it("keeps part units, such as 2.5 thousand", () => {
    expect(send("2.5, 5")).toEqual([2.5, 5]);
  });

  it("refuses what it can't read instead of leaving it out", () => {
    expect(send("1000, about 5000")).toContain("can't be read");
    expect(send("1000, -5")).toContain("can't be read");
    expect(send(" ")).toContain("at least one quantity");
  });

  it("asks for board by its grade and size, priced per MSF", () => {
    const sheet = {
      ...blankItem(),
      isBoard: true,
      materialId: "7",
      width: "48",
      length: "96 1/2",
      quantities: "500",
      priceUnitCode: "MSF",
    };
    expect(itemsToSend([sheet])).toEqual({
      items: [
        {
          board: { materialId: 7, width16ths: 768, length16ths: 1544 },
          breaks: [{ quantity: 500, unitCode: "EAC", priceUnitCode: "MSF" }],
        },
      ],
    });
    expect(itemsToSend([{ ...sheet, materialId: "" }])).toHaveProperty("error");
    expect(itemsToSend([{ ...sheet, length: "" }])).toHaveProperty("error");
  });
});
