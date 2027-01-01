import { describe, expect, it } from "@effect/vitest";
import { chooseStyle } from "../src/quoting/conversionStyle.ts";
import { placeSteps } from "../src/quoting/placeSteps.ts";

/** Where a step left off a route goes, and which style a quote's words mean (docs/quoting.md). */

describe("placeSteps", () => {
  const on = (machineCode: string) => ({ machineCode, missing: false });
  const off = (machineCode: string | null) => ({ machineCode, missing: true });
  const route = (...steps: ReadonlyArray<readonly [number, string]>) =>
    steps.map(([seq, machineCode]) => ({ seq, machineCode }));

  it("goes after the quoted step ahead of it, and the others keep their numbers", () => {
    const { added, renumber } = placeSteps(route([20, "A"], [30, "C"]), [
      on("A"),
      off("B"),
      on("C"),
      off("D"),
    ]);
    expect([...added]).toEqual([
      [1, 25],
      [3, 40],
    ]);
    expect(renumber.size).toBe(0);
  });

  it("numbers the route again when there is no room", () => {
    const { added, renumber } = placeSteps(route([1, "A"], [2, "C"]), [on("A"), off("B"), on("C")]);
    expect([...added]).toEqual([[1, 20]]);
    expect([...renumber]).toEqual([
      [1, 10],
      [2, 30],
    ]);
  });

  it("does not add a step somebody has put on by hand, or one with no machine", () => {
    const { added } = placeSteps(route([10, "A"], [20, "B"]), [on("A"), off("B"), off(null)]);
    expect(added.size).toBe(0);
    // But a second pass on a machine the route has once is still missing.
    const twice = placeSteps(route([10, "A"]), [on("A"), off("A")]);
    expect([...twice.added]).toEqual([[1, 20]]);
  });
});

describe("chooseStyle", () => {
  const style = (
    id: number,
    styleNo: string,
    fluteCode: string,
    description = "",
    live = true,
  ) => ({
    id,
    styleNo,
    fluteCode,
    description,
    live,
    nonCorrugated: false,
    blankLayout: null,
  });
  const styles = [
    style(1, "0201", "C", "C Regular Slotted Carton"),
    style(2, "0201", "D", "D Regular Slotted Carton"),
    style(3, "0201", "B", "B Regular Slotted Carton", false),
    style(4, "204", "C", "C Centre Special"),
  ];
  const flutes = [{ code: "D", description: "ZZ double wall", boardFlutes: ["B", "C"] }];
  const pick = (words: string, flute: string | null) => chooseStyle(styles, flutes, words, flute);

  it("takes the style in the quote's flute, though its number is written another way", () => {
    expect(pick("RSC", "C")).toMatchObject({ id: 1, copyOf: null });
    // One switched off is still that style in that flute: there can be no second.
    expect(pick("RSC", "B")).toMatchObject({ id: 3 });
    expect(pick("FOL top RSC bottom", "C")).toMatchObject({ id: 4 });
  });

  it("copies it from the flute nearest the quote's", () => {
    expect(pick("RSC", "BC")).toMatchObject({
      id: null,
      copyOf: 2,
      fluteCode: "BC",
      description: "BC Regular Slotted Carton",
    });
    expect(pick("RSC", "EB")).toMatchObject({ id: null, copyOf: 1, fluteCode: "EB" });
  });

  it("is never blank when the quote has a style", () => {
    expect(pick("ZZ odd shape", "C")).toMatchObject({ id: null, styleNo: "CUSTOM" });
    expect(pick("Kit", null)).toMatchObject({ id: null, styleNo: "KIT" });
    expect(pick("", "C")).toBeNull();
  });

  it("never calls a board by another's thickness", () => {
    const solid = (id: number, styleNo: string, fluteCode: string, description: string) => ({
      ...style(id, styleNo, fluteCode, description),
      nonCorrugated: true,
    });
    const pads = [style(1, "0901", "C", "C Pad"), solid(2, "0901", "A", "0901 Pad 10pt Flute")];
    const pad = (words: string, flute: string | null, material: string) =>
      chooseStyle(pads, flutes, words, flute, material);
    expect(pad("Pad", null, "10pt liner")).toMatchObject({ id: 2 });
    // A 40pt pad, a chipboard sheet and a hex pad each get a pad style that names none.
    for (const choice of [
      pad("Pad", null, "40pt chipboard"),
      pad("Sheet", null, "40pt chipboard"),
      chooseStyle(pads.slice(1), flutes, "Pad", "HC", '0.5" hex'),
    ]) {
      expect(choice?.id).toBeNull();
      expect(choice?.description).not.toMatch(/pt/);
      expect(choice?.description).toContain("Pad");
    }
    // One of its own thickness comes first, and then one that names none.
    const more = [...pads, solid(3, "0901", "NA", "Pad"), solid(4, "0901", "40", "0901 Pad")];
    expect(chooseStyle(more, flutes, "Pad", null, "40pt chipboard")).toMatchObject({ id: 4 });
    expect(chooseStyle(more, flutes, "Pad", null, "24pt chipboard")).toMatchObject({ id: 3 });
  });
});
