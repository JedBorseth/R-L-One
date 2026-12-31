import type { FloorJob, JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { shortArrival } from "@/components/floor/arrived";
import { finishedStep } from "@/components/floor/finished-job";
import { byDay, workLeft, workTimeText } from "@/components/floor/job-queue";

const job = (over: Partial<FloorJob>) =>
  ({
    seq: 20,
    plannedQty: 240,
    bookedQty: 0,
    scrappedQty: 0,
    remainingQty: 240,
    setupHours: 0,
    setupMinutes: 0,
    runSpeed: 0,
    ...over,
  }) as FloorJob;

type Step = JobSheet["operations"][number];
const step = (seq: number, over: Partial<Step> = {}) =>
  ({
    seq,
    piece: "outer",
    machineCode: `ZZM${seq}`,
    outsideProcess: null,
    plannedQty: 240,
    bookedQty: 0,
    completedAt: null,
    ...over,
  }) as Step;
const sheet = (...operations: ReadonlyArray<Step>) => ({ woNo: 1, operations });
const done = new Date("2026-12-31T12:00:00Z");

describe("the time left on a machine's list", () => {
  it("says how many jobs have no time instead of counting them as none", () => {
    const timed = job({ remainingQty: 600, runSpeed: 600 });
    expect(workTimeText(workLeft([timed]))).toBe("about 1 h");
    expect(workTimeText(workLeft([timed, job({}), job({})]))).toBe(
      "about 1 h + 2 jobs with no time set",
    );
    expect(workTimeText(workLeft([job({})]))).toBe("1 job with no time set");
    expect(workTimeText(workLeft([]))).toBe("");
  });
});

describe("what came from the step before", () => {
  const short = step(10, { bookedQty: 235, completedAt: done });

  it("is what that step made, once it is finished", () => {
    expect(shortArrival(job({}), sheet(short, step(20)))).toEqual({
      from: "ZZM10",
      qty: 235,
      left: 235,
    });
    expect(
      shortArrival(job({ bookedQty: 100, scrappedQty: 5 }), sheet(short, step(20)))?.left,
    ).toBe(130);
  });

  it("is not said while more can come, when enough came, or when it counts something else", () => {
    const arrival = (over: Partial<Step>) =>
      shortArrival(job({}), sheet({ ...short, ...over } as Step, step(20)));
    expect(arrival({ completedAt: null })).toBeNull();
    expect(arrival({ bookedQty: 240 })).toBeNull();
    expect(arrival({ bookedQty: 0 })).toBeNull();
    expect(arrival({ plannedQty: 120 })).toBeNull();
    expect(arrival({ piece: "inner" as Step["piece"] })).toBeNull();
    expect(shortArrival(job({}), null)).toBeNull();
  });
});

describe("the tags of a finished job", () => {
  it("are for the tablet's last finished step, going to the next", () => {
    const steps = sheet(
      step(10, { completedAt: done }),
      step(20, { completedAt: done }),
      step(30, { outsideProcess: "ZZ laminating" }),
    );
    expect(finishedStep(steps, ["ZZM10"])).toMatchObject({ seq: 10, nextMachineCode: "ZZM20" });
    expect(finishedStep(steps, ["ZZM10", "ZZM20"])).toMatchObject({
      seq: 20,
      nextMachineCode: "outwork",
    });
    expect(finishedStep(steps, ["ZZM30"])).toBeNull();
  });
});

it("lists the days in order when a shipped job was put last", () => {
  const on = (plannedOn: string) => job({ plannedOn: plannedOn as never });
  expect(byDay([on("2027-01-05"), on("2027-01-04"), on("2027-01-05")]).map(([d]) => d)).toEqual([
    "2027-01-04",
    "2027-01-05",
  ]);
});
