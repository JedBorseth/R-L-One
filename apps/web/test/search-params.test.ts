import { readdirSync, readFileSync } from "node:fs";
import { salesOrderStatuses } from "@rl-one/domain/literals";
import { describe, expect, it } from "vitest";
import {
  boolean,
  day,
  literal,
  number,
  onlyParams,
  searchParams,
  string,
} from "../src/lib/search-params.ts";

/** What the page is given: the router lays the validated params over the address's own. */
const onPage = (
  validate: (search: Record<string, unknown>) => object,
  typed: Record<string, unknown>,
) => ({ ...typed, ...validate(typed) });

const parse = searchParams({
  customer: string,
  outstanding: boolean,
  order: number,
  status: literal(salesOrderStatuses),
});

describe("searchParams", () => {
  it("keeps params of the right type, as the router decoded them", () => {
    expect(
      parse({ customer: "ZZTEST", outstanding: false, order: 12, status: "complete" }),
    ).toEqual({ customer: "ZZTEST", outstanding: false, order: 12, status: "complete" });
  });

  it("leaves out params that are missing", () => {
    expect(parse({})).toEqual({});
    expect(Object.keys(parse({ customer: "ZZ" }))).toEqual(["customer"]);
  });

  it("drops params of the wrong type and unknown values", () => {
    expect(
      parse({ customer: [12], outstanding: "yes", order: "12", status: "shipped", other: "x" }),
    ).toEqual({});
    expect(parse({ order: Number.NaN, status: null })).toEqual({});
  });

  it("reads a bare number typed into the address as text", () => {
    expect(parse({ customer: 10239 })).toEqual({ customer: "10239" });
  });

  it("never lets a dropped value through to the page as it was typed", () => {
    expect(onPage(parse, { customer: [12], order: "soon", status: 5 })).toEqual({});
    const byHand = onlyParams((search) => (search.view === "all" ? { view: "all" } : {}));
    expect(onPage(byHand, { view: 5, from: 1 })).toEqual({});
    expect(onPage(byHand, { view: "all", from: 1 })).toEqual({ view: "all" });
  });

  it("takes a day only when the calendar has it", () => {
    const parseDay = searchParams({ from: day });
    expect(parseDay({ from: "2028-02-29" })).toEqual({ from: "2028-02-29" });
    for (const from of ["2026-02-31", "2026-13-01", "soon", "", 2026, true]) {
      expect(onPage(parseDay, { from })).toEqual({});
    }
  });

  it("wraps every validator a route writes by hand", () => {
    const routes = new URL("../src/routes/", import.meta.url);
    const bare = readdirSync(routes, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) => /validateSearch: \(/.test(readFileSync(new URL(file, routes), "utf8")));
    expect(bare).toEqual([]);
  });
});
