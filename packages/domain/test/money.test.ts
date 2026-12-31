import { expect, it } from "vitest";
import { roundCents, roundMoney, toCents } from "../src/index.ts";

it("rounds half a cent up, as the database does, whatever the float says", () => {
  // Math.round(343.7 * 5) / 100 is 17.18: the float is a hair under the half cent.
  expect(roundMoney((343.7 * 5) / 100)).toBe(17.19);
  expect(roundMoney(1.005)).toBe(1.01);
  expect(roundMoney(25 * 1.005)).toBe(25.13);
  expect(roundMoney(17.1849)).toBe(17.18);
  // Away from zero, for what a deposit takes off.
  expect(roundMoney(-0.005)).toBe(-0.01);
  expect(roundMoney((-343.7 * 5) / 100)).toBe(-17.19);
  expect(toCents(1.005)).toBe(101);
  expect(toCents(-17.19)).toBe(-1719);
  expect(roundCents((34370 * 5) / 100)).toBe(1719);
});
