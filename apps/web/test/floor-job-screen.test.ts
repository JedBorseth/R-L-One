import type { FloorJob, JobBoardStatus, JobHold } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { cadMismatch, isCad, namedRevision } from "@/components/floor/cad";
import { startProblems } from "@/components/floor/start-checks";

/** The shop floor job screen's rules (Trello card 102): CADs, and why a job can't start. */

const file = (fileName: string, note = "", uploadedAt = new Date("2026-12-01T12:00:00Z")) => ({
  fileName,
  note,
  uploadedAt,
});

describe("CAD files", () => {
  it("knows a CAD by its type, or by its name or note", () => {
    expect(isCad(file("ZZ100.dxf"))).toBe(true);
    expect(isCad(file("ZZ100.ard"))).toBe(true);
    expect(isCad(file("ZZ100 CAD.pdf"))).toBe(true);
    expect(isCad(file("ZZ100_cad.pdf"))).toBe(true);
    expect(isCad(file("drawing.pdf", "Dieline from the customer"))).toBe(true);
    expect(isCad(file("artwork.pdf"))).toBe(false);
    expect(isCad(file("cadence.pdf"))).toBe(false);
  });

  it("reads the revision a file names", () => {
    expect(namedRevision(file("ZZ100 CAD rev 3.pdf"))).toBe(3);
    expect(namedRevision(file("ZZ100-CAD-v2.dxf"))).toBe(2);
    expect(namedRevision(file("ZZ100.pdf", "Version 4"))).toBe(4);
    expect(namedRevision(file("ZZ100 CAD.pdf"))).toBeNull();
  });

  it("tells the operator to stop when the CAD may be old", () => {
    const made = new Date("2026-12-10T12:00:00Z");
    // Names the job's version: fine, whenever it was added.
    expect(cadMismatch(file("CAD rev 2.pdf"), { versionNo: 2, versionCreatedAt: made })).toBeNull();
    // Names another revision.
    expect(cadMismatch(file("CAD rev 1.pdf"), { versionNo: 2, versionCreatedAt: made })).toContain(
      "revision 1",
    );
    // Added before the item version the job makes was made.
    expect(cadMismatch(file("CAD.pdf"), { versionNo: 2, versionCreatedAt: made })).toContain(
      "before version 2",
    );
    // Added after it.
    expect(
      cadMismatch(file("CAD.pdf", "", new Date("2026-12-11T12:00:00Z")), {
        versionNo: 2,
        versionCreatedAt: made,
      }),
    ).toBeNull();
  });
});

const job = (patch: Partial<FloorJob> = {}) =>
  ({
    woNo: 10001,
    boardMissing: false,
    kitJob: false,
    handWork: false,
    manualTime: false,
    jobSheetPrinted: true,
    jobSheetVoidNote: "",
    loadedQty: 100,
    previousMachineCode: null,
    ...patch,
  }) as FloorJob;

const board = (patch: Partial<JobBoardStatus>) =>
  ({ woNo: 10001, state: "issued", dueOn: null, tooling: [], ink: [], ...patch }) as JobBoardStatus;

describe("why a job can't start", () => {
  const can = { board: undefined, canBook: true, canIssue: false };

  it("has nothing to say about a job that is ready", () => {
    expect(startProblems(job(), can)).toEqual([]);
  });

  it("says the board is not in, when it is due, and to see purchasing", () => {
    const [problem] = startProblems(job({ boardMissing: true }), {
      ...can,
      board: board({ state: "ordered", dueOn: "2026-12-28" as JobBoardStatus["dueOn"] }),
    });
    expect(problem?.stops).toBe(true);
    expect(problem?.text).toContain("not in yet, due 12/28/26");
    expect(problem?.who).toBe("See purchasing.");
  });

  it("offers to issue board only when it is in, to somebody who may", () => {
    const offered = (canIssue: boolean, state: JobBoardStatus["state"]) =>
      startProblems(job({ boardMissing: true }), { ...can, canIssue, board: board({ state }) })[0];
    expect(offered(true, "from_stock")).toMatchObject({ stops: true, issues: true });
    expect(offered(true, "received")?.who).toBe("Issue it here first, or see the warehouse.");
    expect(offered(false, "received")).toMatchObject({ issues: false });
    expect(offered(true, "to_order")).toMatchObject({ issues: false, who: "See purchasing." });
  });

  it("keeps Start away from a job on hold, and says why", () => {
    const hold = { reason: "ZZ new print", heldBy: "ZZ Planner", heldOn: "2026-12-28" };
    const [problem] = startProblems(job({ hold: hold as JobHold }), can);
    expect(problem).toMatchObject({ stops: true, who: "See planning." });
    expect(problem?.text).toContain("ZZ new print");
  });

  it("names the machine whose step has not been booked", () => {
    const [problem] = startProblems(job({ loadedQty: 0, previousMachineCode: "ZZSL" }), can);
    expect(problem?.stops).toBe(false);
    expect(problem?.text).toContain("ZZSL");
    expect(problem?.who).toBe("See the ZZSL operator, or the office.");
  });

  it("sends an unprinted job sheet to planning", () => {
    const [problem] = startProblems(job({ jobSheetPrinted: false }), can);
    expect(problem?.who).toBe("See planning.");
  });

  it("gives every reason, each with who fixes it", () => {
    const problems = startProblems(job({ manualTime: true, boardMissing: true }), {
      ...can,
      canBook: false,
    });
    expect(problems.map((p) => p.key)).toEqual(["account", "manual", "board"]);
    expect(problems.every((p) => p.text !== "" && p.who !== "")).toBe(true);
  });
});
