import { describe, expect, it } from "vitest";
import {
  boxesRates,
  makeQuotingContext,
  partitionRates,
  quoteEngine,
  quoteEngines,
  runQuote,
} from "../../src/quoting/index.ts";

/** Setup › Machines is the one machine rate table: every quote type's rows read it. */

const machine = (code: string, patch: Record<string, number> = {}) => ({
  code,
  description: `ZZ ${code}`,
  operators: 2,
  runSpeed: 900,
  setupMinutes: 30,
  labourRate: 40,
  variableRate: 6,
  fixedRate: 4,
  ...patch,
});

const contextWith = (
  rates: Record<string, unknown>,
  machines: ReadonlyArray<ReturnType<typeof machine>>,
) => makeQuotingContext({ settings: {}, rates, books: [], machines }, "2026-12-30");

describe("machine rates from Setup", () => {
  it("fills the row that names the machine in every quote type's table", () => {
    const ctx = contextWith(
      {
        boxes: { machines: [{ key: "gluing", glue: 3, machineCode: "ZZ1" }] },
        partition: {
          machines: { slotter: { machineCode: "ZZ1", setupRate: 99 } },
          manualMachineCode: "ZZ1",
        },
        lamination: { machineCode: "ZZ1" },
        sheeter: { sheeterMachineCode: "ZZ1", laminatorMachineCode: "ZZ1" },
        kitting: { machineCode: "ZZ1" },
        custom: { workcenters: [{ key: "wc_glue", machineCode: "zz1" }] },
      },
      [machine("ZZ1")],
    );
    const row = boxesRates(ctx.savedRates("boxes")).machines.find((m) => m.key === "gluing");
    expect(row).toMatchObject({
      wages: 80,
      noBen: true,
      // What only a box quote knows stays on its row.
      glue: 3,
      hydro: 10,
      setupHrs: 0.5,
      pcsPerHr: 900,
    });
    const partition = partitionRates(ctx);
    expect(partition.machines.slotter).toMatchObject({
      wages: 80,
      machine: 10,
      setupRate: null,
      setupHrs: 0.5,
      pcsHr: 900,
    });
    expect(partition.manualHourly).toBe(45);
    const rates = (key: string) =>
      quoteEngines()
        .find((e) => e.ratesKey === key)
        ?.rates(ctx) as Record<string, unknown>;
    expect(rates("lamination")).toMatchObject({
      crew: 2,
      ratePerPerson: 45,
      setupMin: 30,
      speed: 900,
    });
    expect(rates("sheeter")).toMatchObject({
      sheeterSetupHrs: 0.5,
      sheeterRunPerHr: 900,
      lamHourly: 90,
      lamPcsHr: 900,
    });
    expect(rates("kitting")).toMatchObject({ ratePerPerson: 45 });
    expect(rates("custom").workcenters).toContainEqual(
      expect.objectContaining({
        key: "wc_glue",
        ratePerHr: 90,
        crew: 2,
        defaultSetupMin: 30,
        defaultRunPerHr: 900,
      }),
    );
  });

  it("keeps the row's own figures until the machine has a rate, and for what it leaves at 0", () => {
    const saved = {
      machines: [{ key: "gluing", wages: 100, setupHrs: 0.25, pcsPerHr: 600, machineCode: "ZZ1" }],
    };
    const gluing = (m: ReturnType<typeof machine>) =>
      boxesRates(contextWith({ boxes: saved }, [m]).savedRates("boxes")).machines.find(
        (x) => x.key === "gluing",
      );
    expect(gluing(machine("ZZ1", { labourRate: 0, variableRate: 0, fixedRate: 0 }))).toMatchObject({
      wages: 100,
      noBen: false,
      setupHrs: 0.25,
      pcsPerHr: 600,
    });
    expect(gluing(machine("ZZ1", { runSpeed: 0, setupMinutes: 0 }))).toMatchObject({
      wages: 80,
      setupHrs: 0.25,
      pcsPerHr: 600,
    });
    expect(gluing(machine("ZZ2"))).toMatchObject({ wages: 100, pcsPerHr: 600 });
  });

  it("leaves a supplier's work at the supplier's rate", () => {
    const ctx = contextWith(
      {
        custom: {
          workcenters: [{ key: "wc_glue", kind: "outside", ratePerHr: 12, machineCode: "ZZ1" }],
        },
      },
      [machine("ZZ1")],
    );
    expect(ctx.savedRates("custom")).toEqual({
      workcenters: [{ key: "wc_glue", kind: "outside", ratePerHr: 12, machineCode: "ZZ1" }],
    });
  });

  it("warns of a sheet too big for the die cutter, either way round, once Setup has its size", () => {
    const warned = (sizes: Record<string, number>) => {
      const ctx = contextWith({ boxes: { machines: [{ key: "rotary", machineCode: "ZZ1" }] } }, [
        machine("ZZ1", sizes),
      ]);
      const diecut = quoteEngine("diecut");
      const flat = { ...diecut.defaults(ctx), dcMachine: "rotary", dcShape: "flat", L: 60, W: 40 };
      return runQuote("diecut", flat as never, ctx).result.warnings.some((w) =>
        /too big for the Rotary/.test(w),
      );
    };
    expect(warned({})).toBe(false);
    expect(warned({ maxSheetWidth16ths: 80 * 16, maxSheetLength16ths: 50 * 16 })).toBe(false);
    expect(warned({ maxSheetWidth16ths: 50 * 16, maxSheetLength16ths: 50 * 16 })).toBe(true);
  });
});
