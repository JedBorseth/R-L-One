import { describe, expect, it } from "vitest";
import { endOn } from "../src/lib/sentence.ts";

describe("a sentence that ends on a name", () => {
  it("has one full stop, whether or not the name brings its own", () => {
    expect(endOn("ZZ Boxes Ltd.")).toBe("ZZ Boxes Ltd.");
    expect(endOn("ZZ Boxes")).toBe("ZZ Boxes.");
  });
});
