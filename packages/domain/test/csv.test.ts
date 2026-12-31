import { expect, it } from "vitest";
import { toCsv } from "../src/Csv.ts";

it("writes a sum without the noise of adding decimals", () => {
  expect(toCsv(["Value"], [[59.36 * 3 - 0.00000000002], [0.1 + 0.2], [0.012345], [1200]])).toBe(
    "Value\r\n178.08\r\n0.3\r\n0.012345\r\n1200\r\n",
  );
});
