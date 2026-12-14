import { salesOrderStatuses } from "@rl-one/domain/literals";
import { describe, expect, it } from "vitest";
import { boolean, literal, number, searchParams, string } from "../src/lib/search-params.ts";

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
      parse({ customer: 12, outstanding: "yes", order: "12", status: "shipped", other: "x" }),
    ).toEqual({});
    expect(parse({ order: Number.NaN, status: null })).toEqual({});
  });
});
