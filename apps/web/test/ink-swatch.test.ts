import { describe, expect, it } from "vitest";
import { inkSwatch } from "../src/components/quotes/types/boxes/ink-swatch.ts";

const colour = (name: string, swatch?: string) =>
  inkSwatch({ name, kind: "stock", ...(swatch ? { swatch } : {}) }).colour;

describe("ink swatches", () => {
  it("takes a plain colour word from the name, and says so", () => {
    expect(colour("Black")).not.toBeNull();
    expect(colour("PMS 186 red")).toBe(colour("Red"));
    expect(inkSwatch({ name: "PMS 186 red", kind: "custom" }).note).toBe("red, from the name");
  });
  it("shows none rather than a wrong one", () => {
    for (const name of ["", "PMS 300", "Blue green", "Light blue", "Off-white", "Redwood"]) {
      expect(colour(name), name).toBeNull();
    }
  });
  it("a colour someone picked wins, and is said to be picked", () => {
    expect(colour("PMS 300 blue", "#005eb8")).toBe("#005eb8");
    expect(inkSwatch({ name: "", kind: "stock", swatch: "#005eb8" }).note).toBe(
      "picked on this quote",
    );
  });
});
