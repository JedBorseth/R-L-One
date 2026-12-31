import type { JobBoard } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { boardShortText } from "../src/components/production/board-status.tsx";
import { plannedAndBookedHours } from "../src/components/production/job-hours.ts";

describe("stock board that is short", () => {
  const board = (patch: Partial<JobBoard>) =>
    ({
      state: "from_stock",
      source: "stock",
      inStock: false,
      sheetsRequired: 788,
      issuedQty: 0,
      heldQty: 0,
      stockQty: 72,
      ...patch,
    }) as JobBoard;

  it("says how many sheets, less what is issued, held and left in stock", () => {
    expect(boardShortText(board({}))).toBe("Short 716 sheets of stock board");
    expect(boardShortText(board({ issuedQty: 700, stockQty: 87 }))).toBe(
      "Short 1 sheet of stock board",
    );
  });

  it("says nothing when it is all there, or the board is bought for the job", () => {
    expect(boardShortText(board({ inStock: true, stockQty: 900 }))).toBeNull();
    expect(boardShortText(board({ source: "mill", state: "to_order" }))).toBeNull();
    expect(boardShortText(null)).toBeNull();
  });
});

describe("planned and booked hours", () => {
  const step = {
    machineCode: "ZZ1",
    setupMinutes: 30,
    runSpeed: 1000,
    plannedQty: 2000,
    setupHours: 0.5,
    runHours: 2.25,
  };

  it("adds setup and run, and names a machine whose run can't be worked out", () => {
    expect(plannedAndBookedHours([step])).toEqual({ planned: 2.5, booked: 2.75, noSpeed: [] });
    expect(plannedAndBookedHours([step, { ...step, machineCode: "ZZ2", runSpeed: 0 }])).toEqual({
      planned: 3,
      booked: 5.5,
      noSpeed: ["ZZ2"],
    });
  });
});
