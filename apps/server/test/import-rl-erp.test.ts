import { describe, expect, it } from "@effect/vitest";
import { partitionEngine, slottedEngine } from "@rl-one/domain/quoting";
import type { RlErpLegacy } from "../src/import-rl-erp/legacy.ts";
import {
  canonical,
  fitToDefaults,
  mergeOverStored,
  rlErpRateTables,
  rlErpSettingsPatch,
} from "../src/import-rl-erp/rates.ts";

/** Made-up rl-erp tables (round numbers), shaped like rl-erp's templates. */
const legacy = (over: Partial<RlErpLegacy> = {}): RlErpLegacy => ({
  tables: {
    boxpad: {
      machines: [
        {
          key: "gluing",
          label: "Gluing",
          wages: 10,
          setupHrs: 1,
          pcsPerHr: 100,
          workcenterId: "wc_x",
        },
        {
          key: "rotary",
          label: "Rotary",
          wages: 20,
          noBen: true,
          basis: "sheet",
          pcsPerHr: 200,
          pcsPerHrDW: 150,
          workcenterId: "wc_y",
        },
      ],
      smallSqft: 1000,
      nearBreakPct: 12,
      somethingOld: 1,
    },
    partition: {
      machines: {
        slotter: { label: "Slotter", wages: 10, workcenterId: "wc_s" },
        bobst: { label: "Bobst", wages: 1 },
      },
      chip: { label: "ZZ chip", vendorId: "ven_zz", prices: [5, 4, 3, 2, 1] },
      nearBreakPct: 12,
      manualWorkcenterId: "wc_a",
    },
    sheeter: null,
    lamination: { setupMin: 10, crew: 1 },
    kitting: null,
  },
  boxQuoteDefaults: null,
  settings: {
    defaultMarginPct: 20,
    defaultWastePct: 2,
    minOrderCharge: 50,
    overheadPct: 7,
    overUnderPct: 15,
  },
  shared: { benefits: { cpp: 0.01, ei: 0.02 }, fxBuy: 1.5, usdSell: 1.4 },
  workcenters: [],
  templates: [],
  errors: [],
  ...over,
});

const engines = [
  {
    ratesKey: "boxes",
    defaultRates: () => ({
      machines: [
        {
          key: "gluing",
          label: "G",
          wages: 1,
          noBen: false,
          basis: "piece",
          pcsPerHr: 1,
          pcsPerHrDW: null,
          setupHrs: 0,
          machineCode: null,
        },
      ],
      smallSqft: 5,
      stripMachineCode: null,
    }),
  },
  {
    ratesKey: "partition",
    defaultRates: () => ({
      machines: { slotter: { label: "S", wages: 1, setupRate: 1, machineCode: null } },
      chip: { label: "c", prices: [1, 1, 1, 1, 1] },
      cal: { chip: 0.0625 },
    }),
  },
  { ratesKey: "lamination", defaultRates: () => ({}) },
  {
    ratesKey: "custom",
    defaultRates: () => ({
      defaultMarginPct: 1,
      defaultWastePct: 1,
      minOrderCharge: 1,
      columns: [1],
      workcenters: [
        {
          key: "wc_cnc",
          name: "CNC",
          kind: "machine",
          ratePerHr: 1,
          crew: 1,
          defaultSetupMin: 1,
          defaultRunPerHr: 1,
          unitLabel: "sheets",
          active: true,
          machineCode: null,
        },
      ],
    }),
  },
];

describe("import-rl-erp rates", () => {
  it("keeps what RL One's table has a place for and reports the rest", () => {
    const fit = fitToDefaults(
      { a: 1, rows: [{ key: "x", v: 1 }] },
      {
        a: 2,
        b: 3,
        rows: [
          { key: "x", v: 5, old: true },
          { key: "y", v: 6 },
        ],
      },
    );
    expect(fit.value).toEqual({
      a: 2,
      rows: [
        { key: "x", v: 5 },
        { key: "y", v: 6 },
      ],
    });
    expect(fit.dropped).toEqual(["b", "rows.x.old"]);
  });

  it("maps boxes, partition, lamination and custom", () => {
    const tables = rlErpRateTables(legacy(), engines);
    const byKey = Object.fromEntries(tables.map((t) => [t.ratesKey, t]));
    expect(Object.keys(byKey).sort()).toEqual(["boxes", "custom", "lamination", "partition"]);

    const boxes = byKey.boxes!;
    expect(boxes.value).toEqual({
      machines: [
        {
          key: "gluing",
          label: "Gluing",
          wages: 10,
          setupHrs: 1,
          pcsPerHr: 100,
          noBen: false,
          basis: "piece",
          pcsPerHrDW: null,
        },
        {
          key: "rotary",
          label: "Rotary",
          wages: 20,
          noBen: true,
          basis: "sheet",
          pcsPerHr: 200,
          pcsPerHrDW: 150,
        },
      ],
      smallSqft: 1000,
    });
    expect(boxes.dropped).toEqual([
      "machines.gluing.workcenterId",
      "machines.rotary.workcenterId",
      "somethingOld",
    ]);
    // machine codes are RL One's own: not reported as missing
    expect(boxes.notInRlErp).toEqual([]);

    const partition = byKey.partition!;
    expect(partition.value).toEqual({
      machines: { slotter: { label: "Slotter", wages: 10 } },
      chip: { label: "ZZ chip", prices: [5, 4, 3, 2, 1] },
    });
    expect([...partition.dropped].sort()).toEqual(
      [
        "chip.vendorId",
        "machines.bobst",
        "machines.slotter.workcenterId",
        "manualWorkcenterId",
        "nearBreakPct",
      ].sort(),
    );
    expect(partition.notInRlErp).toEqual(["machines.slotter.setupRate", "cal"]);

    // an engine without a table yet takes rl-erp's as it is
    expect(byKey.lamination!.value).toEqual({ setupMin: 10, crew: 1 });

    // custom: app settings only (work centres need a backup)
    expect(byKey.custom!.value).toEqual({
      defaultMarginPct: 20,
      defaultWastePct: 2,
      minOrderCharge: 50,
    });
  });

  it("maps a backup's work centres onto custom rows", () => {
    const tables = rlErpRateTables(
      legacy({
        workcenters: [
          {
            id: "wc_cnc",
            name: "ZZ cutter",
            kind: "machine",
            ratePerHr: 90,
            crew: 2,
            defaultSetupMin: 10,
            defaultRunPerHr: 30,
            unitLabel: "partitions",
            active: false,
            createdAt: "2026-01-01",
          },
        ],
      }),
      engines,
    );
    const custom = tables.find((t) => t.ratesKey === "custom")!;
    expect(custom.value.workcenters).toEqual([
      {
        key: "wc_cnc",
        name: "ZZ cutter",
        kind: "machine",
        ratePerHr: 90,
        crew: 2,
        defaultSetupMin: 10,
        defaultRunPerHr: 30,
        unitLabel: "pcs",
        active: false,
      },
    ]);
  });

  it("keeps RL One's own fields when re-imported", () => {
    const stored = {
      machines: [{ key: "gluing", wages: 1, machineCode: "ZZM1" }],
      stripMachineCode: "ZZM2",
    };
    const merged = mergeOverStored(stored, { machines: [{ key: "gluing", wages: 10 }] });
    expect(merged).toEqual({
      machines: [{ key: "gluing", wages: 10, machineCode: "ZZM1" }],
      stripMachineCode: "ZZM2",
    });
    expect(canonical(mergeOverStored(merged, { machines: [{ key: "gluing", wages: 10 }] }))).toBe(
      canonical(merged),
    );
  });

  it("carries the gross profit rl-erp starts a box quote from into the boxes table", () => {
    const boxes = (boxQuoteDefaults: RlErpLegacy["boxQuoteDefaults"]) =>
      rlErpRateTables(legacy({ boxQuoteDefaults }), [slottedEngine]).find(
        (t) => t.ratesKey === "boxes",
      )!;
    const imported = boxes({ gp: 27.5, style: "slotted" });
    expect(imported.value.gpPct).toBe(27.5);
    expect(imported.notInRlErp).not.toContain("gpPct");
    // Without a starting gross profit the table keeps RL One's.
    const none = boxes(null);
    expect(none.value).not.toHaveProperty("gpPct");
    expect(none.notes).toContain(
      "boxpad.js has no starting gross profit (DEFAULTS gp): gpPct left as it is",
    );
  });

  it("carries rl-erp's chipboard roll rates into the partition table (round 22)", () => {
    const tables = rlErpRateTables(
      legacy({
        tables: {
          ...legacy().tables,
          partition: { chipRoll: { lbPerMSF: 9, perTon: 99, tonLbs: 2000, vendorId: "ven_zz" } },
        },
      }),
      [partitionEngine],
    );
    const partition = tables.find((t) => t.ratesKey === "partition")!;
    expect(partition.value.chipRoll).toEqual({ lbPerMSF: 9, perTon: 99, tonLbs: 2000 });
    expect(partition.dropped).toEqual(["chipRoll.vendorId"]);
  });

  it("maps the shared settings, leaving out rl-erp's overs (RL orders none)", () => {
    const { patch, notes } = rlErpSettingsPatch(legacy());
    expect(notes.some((n) => n.startsWith("overs % is not imported"))).toBe(true);
    expect(patch).toEqual({
      benefits: { cpp: 0.01, ei: 0.02 },
      fxUSDCAD: 1.5,
      usdSell: 1.4,
      overheadPct: 7,
      overUnderPct: 15,
      nearBreakPct: 12,
    });
  });
});
