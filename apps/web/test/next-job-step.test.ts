import { describe, expect, it } from "vitest";
import {
  type JobProgress,
  type JobStep,
  nextJobStep,
} from "../src/components/production/next-job-step.ts";

const fresh: JobProgress = {
  outstanding: true,
  sheetPrinted: false,
  started: false,
  boardMissing: true,
  stepsLeft: true,
  stockWaiting: false,
  readyToShip: false,
  toClose: false,
};
const everything: Record<JobStep, boolean> = {
  print: true,
  issue: true,
  book: true,
  stock: true,
  ship: true,
  complete: true,
};
const next = (job: Partial<JobProgress>, may: Partial<Record<JobStep, boolean>> = {}) =>
  nextJobStep({ ...fresh, ...job }, { ...everything, ...may });

describe("a job's next step", () => {
  it("follows the work: sheet, board, production, stock, shipping, completing", () => {
    const printed = { sheetPrinted: true };
    const board = { ...printed, boardMissing: false };
    const made = { ...board, stepsLeft: false, started: true };
    expect(next({})).toBe("print");
    expect(next(printed)).toBe("issue");
    expect(next(board)).toBe("book");
    expect(next({ ...made, stockWaiting: true })).toBe("stock");
    expect(next({ ...made, readyToShip: true })).toBe("ship");
    expect(next({ ...made, toClose: true })).toBe("complete");
    expect(next(made)).toBeNull();
  });

  it("keeps booking first while the run isn't finished, though some is already made", () => {
    expect(
      next({ started: true, boardMissing: false, stockWaiting: true, readyToShip: true }),
    ).toBe("book");
  });

  it("doesn't ask for the sheet of a job already on the floor", () => {
    expect(next({ started: true, boardMissing: false })).toBe("book");
  });

  it("closes a job that has shipped in full rather than making more", () => {
    expect(next({ started: true, boardMissing: false, stockWaiting: true, toClose: true })).toBe(
      "complete",
    );
  });

  it("skips what the viewer may not do", () => {
    expect(next({}, { print: false })).toBe("issue");
    const none = { print: false, issue: false, book: false, stock: false, ship: false };
    expect(next({}, { ...none, complete: false })).toBeNull();
  });

  it("still offers to ship what a complete job left in stock", () => {
    expect(
      next({ outstanding: false, boardMissing: false, stepsLeft: false, readyToShip: true }),
    ).toBe("ship");
  });
});
