import { describe, expect, it } from "vitest";
import {
  floorNotes,
  machineSlotOf,
  unroutedNote,
  unroutedSteps,
  unroutedText,
  withRateMachine,
  withUnrouted,
} from "../../src/quoting/index.ts";

/** Quoted steps and their machines (docs/quoting.md, "Machines for quoted steps"). */

describe("the machine kept on a rate", () => {
  const blank = (now: string) => now === "";
  const put = (ratesKey: string, step: string, saved: unknown, inUse: unknown = saved) =>
    withRateMachine(saved, inUse, machineSlotOf(ratesKey, step)!, "ZZ1", blank);

  it("goes only on a rate that names none", () => {
    const rows = [
      { key: "gluing", rate: 5 },
      { key: "jumbo", machineCode: "ZZOWN" },
    ];
    expect(put("boxes", "gluing", { machines: rows })).toEqual({
      machines: [{ key: "gluing", rate: 5, machineCode: "ZZ1" }, rows[1]],
    });
    const saved = { machines: rows };
    expect(put("boxes", "jumbo", saved)).toBe(saved);
  });

  it("finds each rate table's own place for it", () => {
    // A lamination quote's gluing is priced from the box quotes' machine.
    expect(machineSlotOf("lamination", "gluing")).toEqual(machineSlotOf("boxes", "gluing"));
    expect(put("lamination", "laminator", { crew: 2 })).toEqual({ crew: 2, machineCode: "ZZ1" });
    expect(put("partition", "slotter", {}, { machines: { slotter: { rate: 9 } } })).toEqual({
      machines: { slotter: { machineCode: "ZZ1" } },
    });
    // So is a Custom quote's step on one of the box quotes' machines.
    expect(machineSlotOf("custom", "box:aopack")).toEqual(machineSlotOf("boxes", "aopack"));
    // A rate since deleted from the table is not brought back.
    const saved = { workcenters: [] };
    expect(put("custom", "zzgone", saved)).toBe(saved);
  });

  it("is not kept where the machine differs from job to job", () => {
    expect(machineSlotOf("boxes", "tbd")).toBeNull();
    expect(machineSlotOf("partition", "assembly")).toBeNull();
    // Nor where the step is on the machine itself.
    expect(machineSlotOf("custom", "machine:ZZ1")).toBeNull();
  });
});

describe("the note of steps off the route", () => {
  const print = "Jumbo printing: 2 colours: Black, Red";

  it("is read back step by step, though a step's words hold commas", () => {
    const text = unroutedText(`ZZ first line\n${unroutedNote(["AOpack", print, "ZZ typed"])}`)!;
    const { named, other } = unroutedSteps(text, ["AOpack", print, "Gluing"]);
    expect([...named].sort()).toEqual(["AOpack", print]);
    expect(other).toEqual(["ZZ typed"]);
  });

  it("goes when every step is on, and leaves the other notes", () => {
    const notes = `ZZ first line\n${unroutedNote(["AOpack", "Gluing"])}\nZZ last line`;
    expect(unroutedText(withUnrouted(notes, ["Gluing"]))).toBe("Gluing");
    expect(withUnrouted(notes, [])).toBe("ZZ first line\nZZ last line");
  });

  it("leaves off for the floor the work a machine on the route does after all", () => {
    const step = (machineDescription: string, ...capabilities: ReadonlyArray<string>) => ({
      machineDescription,
      capabilities,
    });
    const strip = "Hand strip waste (difficulty 1)";
    const notes = `ZZ first line\n${unroutedNote(["Flatbed die cut", strip, "Gluing"])}`;
    expect(floorNotes(notes, [step("ZZ press")])).toBe(notes);
    expect(floorNotes(notes, [step("ZZ bench", "die_cutter")])).toBe(
      `ZZ first line\n${unroutedNote([strip, "Gluing"])}`,
    );
    const both = [step("Hand Die Cutter"), step("Stripping Easy")];
    expect(floorNotes(unroutedNote(["Flatbed die cut", strip]), both)).toBe("");
    // A step's words after a comma are not dropped with the step.
    const cut = unroutedNote(["Flatbed die cut, 2 out"]);
    expect(floorNotes(cut, both)).toBe(cut);
  });
});
