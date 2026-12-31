import { describe, expect, it } from "vitest";
import { trayFolds } from "@/components/production/tray-folds";

// A made-up tray: 40" floor on a 51 9/16" blank, scored 5 11/16 - 40 3/16 - 5 11/16.
const tray = {
  length16ths: 640,
  width16ths: 480,
  blankLength16ths: 825,
  blankWidth16ths: 664,
  crossScores16ths: [91, 643, 91],
  millScores16ths: [],
};

describe("where a tray's blank is folded", () => {
  it("draws the side the scores say, not half of blank less floor", () => {
    expect(trayFolds(tray).along).toBe(91);
  });

  it("works it out when the scores do not make the blank", () => {
    expect(trayFolds(tray).across).toBe(92);
    expect(trayFolds({ ...tray, crossScores16ths: [80, 640, 80] }).along).toBe(92.5);
  });
});
