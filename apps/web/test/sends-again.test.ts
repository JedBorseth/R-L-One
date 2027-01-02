import { expect, it } from "vitest";
import { isSentAgain, sendsAgain } from "../src/lib/sends-again.ts";

it("marks only what a screen sends again itself, and leaves it as it was", () => {
  const payload = { partNo: "ZZ-1", quantity: 5 };
  expect(isSentAgain(payload)).toBe(false);
  expect(sendsAgain(payload)).toBe(payload);
  expect(isSentAgain(payload)).toBe(true);
  expect(Object.keys(payload)).toEqual(["partNo", "quantity"]);
  expect(isSentAgain({ ...payload })).toBe(false);
  expect(isSentAgain(undefined)).toBe(false);
});
