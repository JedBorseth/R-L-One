import { describe, expect, it } from "vitest";
import {
  decodeFilters,
  decodeSorting,
  encodeFilters,
  encodeSorting,
  tableSearch,
} from "../src/components/data-table/url-state.ts";

describe("table search params", () => {
  it("keeps the table keys and drops defaults and junk", () => {
    expect(tableSearch({ q: "box", f: "creditStatus:on_stop", sort: "-name", page: 3 })).toEqual({
      q: "box",
      f: "creditStatus:on_stop",
      sort: "-name",
      page: 3,
    });
    expect(tableSearch({ q: "", page: 1, other: "x" })).toEqual({});
    expect(tableSearch({ page: "two" })).toEqual({});
    // An empty filter or sort is kept: the user cleared the list's starting one.
    expect(tableSearch({ f: "", sort: "" })).toEqual({ f: "", sort: "" });
  });

  it("reads a numeric search as text", () => {
    expect(tableSearch({ q: 1042 })).toEqual({ q: "1042" });
  });

  it("round-trips faceted filters, escaping the separators", () => {
    const filters = [
      { id: "status", value: ["open", "part_received"] },
      { id: "rep", value: ["A,B", "C:D;E", "100%"] },
    ];
    const f = encodeFilters(filters);
    expect(f.startsWith("status:open,part_received;rep:")).toBe(true);
    expect(decodeFilters(f)).toEqual(filters);
    expect(encodeFilters([{ id: "status", value: [] }])).toBe("");
    expect(decodeFilters("")).toEqual([]);
    expect(decodeFilters("broken;status:open")).toEqual([{ id: "status", value: ["open"] }]);
  });

  it("round-trips sorting", () => {
    const sorting = [
      { id: "poNo", desc: true },
      { id: "name", desc: false },
    ];
    expect(encodeSorting(sorting)).toBe("-poNo,name");
    expect(decodeSorting("-poNo,name")).toEqual(sorting);
    expect(decodeSorting("")).toEqual([]);
  });
});
