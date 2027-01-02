import { describe, expect, it } from "vitest";
import { type BoardSpec, QuoteMoveType, QuotingMachine } from "../../src/Quote.ts";
import type { BoardPricer, BoardResolution } from "../../src/quoting/board.ts";
import { customStylesOf, moveCustomQuote, suggestedMove } from "../../src/quoting/change-type.ts";
import { DEFAULT_SETTINGS, priceBreaks } from "../../src/quoting/common.ts";
import { runQuote } from "../../src/quoting/index.ts";
import { isSheetTooSmall } from "../../src/quoting/over-layout.ts";
import type { BoxesInputs } from "../../src/quoting/types/boxes.ts";
import {
  type CustomInputs,
  customEngine,
  customRatesInUse,
  newCustomOp,
} from "../../src/quoting/types/custom.ts";
import type { CalcResult, QuotingContext } from "../../src/quoting/types.ts";

// Made-up records (ZZ) on the placeholder rates: every board is $100/MSF.

const resolve = (spec: BoardSpec): BoardResolution => ({
  ok: true,
  bookCode: "ZZBOOK",
  supplier: "ZZ Board",
  currency: "CAD",
  tier: { key: "t1", label: "Any", minMsf: 0 },
  basePerMSF: 100,
  adders: [],
  surchargePct: 0,
  perMSF: 100,
  perMSFCAD: 100,
  setupCharge: 0,
  label: `ZZ ${spec.grade}`,
  warnings: [],
  nextTier: null,
});
const board: BoardPricer = {
  books: [],
  resolve,
  compare: (spec) => [resolve(spec)],
  label: (spec) => `ZZ ${spec.wall} ${spec.grade}`,
  grades: () => [],
  flutes: () => [],
  upgrades: () => [],
};
const ctx: QuotingContext = {
  settings: DEFAULT_SETTINGS,
  savedRates: (key) =>
    key === "boxes" ? { machines: [{ key: "aopack", machineCode: "ZZAO" }] } : undefined,
  board,
  machines: [
    new QuotingMachine({
      code: "ZZBAND",
      description: "ZZ band saw",
      operators: 1,
      runSpeed: 0,
      setupMinutes: 0,
      labourRate: 0,
      variableRate: 0,
      fixedRate: 0,
    }),
  ],
  today: "2026-12-30",
};

const C_SW: BoardSpec = {
  wall: "SW",
  flute: "C",
  grade: "ECT32",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
};

const custom = (over: Record<string, unknown> = {}): CustomInputs =>
  customEngine.normalize(
    {
      style: "Tray",
      dims: { L: 16, W: 12, D: 3 },
      columns: { mode: "qty", values: [500, 1000] },
      board: [{ desc: "Tray", board: C_SW }],
      ...over,
    },
    ctx,
  );
const onCentre = (key: string, desc?: string) => newCustomOp(customRatesInUse(ctx), key, desc);
const move = (I: CustomInputs, to: QuoteMoveType, title = "ZZ tray") =>
  moveCustomQuote(I, to, customEngine.calc(I, ctx).columns, title, ctx);
/** The moved quote as its new type keeps it. */
const moved = (I: CustomInputs, to: QuoteMoveType) => {
  const run = runQuote(to, move(I, to).inputs, ctx);
  return { inputs: run.inputs as unknown as BoxesInputs, result: run.result };
};

describe("where a Custom quote belongs", () => {
  it("reads its style, and a die for one that is die cut", () => {
    const of = (over: Record<string, unknown>, title = "") => suggestedMove(custom(over), title);
    expect(of({ style: "Tray" })).toBe("tray");
    expect(["RSC", "HSC", "FOL"].map((style) => of({ style }))).toEqual([
      "slotted",
      "slotted",
      "slotted",
    ]);
    expect(of({ style: "Pad" })).toBe("pad");
    expect(of({ style: "Die-cut" })).toBe("diecut");
    expect(of({ style: "Tray", dieRef: "ZZ-D1" })).toBe("diecut");
    expect(of({ style: "Tray", tooling: [{ desc: "Cutting die", cost: 1 }] })).toBe("diecut");
    expect(of({ style: "Tray", ops: [onCentre("wc_rotary")] })).toBe("diecut");
    // A person picks these: no one type is meant, or a lid and a base are two pieces.
    expect(of({ style: "Display" })).toBeNull();
    expect(of({ style: "Tray" }, "ZZ telescopic tray")).toBeNull();
  });

  it("names the Custom styles found under each type", () => {
    expect(customStylesOf("tray")).toEqual(["Tray"]);
    expect(customStylesOf("slotted")).toEqual(["RSC", "HSC", "FOL"]);
    expect(customStylesOf("partition")).toEqual([]);
  });
});

describe("moving a Custom quote", () => {
  it("moves an imported tray with typed prices and nothing to lose, its prices to the cent", () => {
    // As an old quote was read in: two empty steps, the board only in words, prices typed.
    const I = custom({
      ops: [{}, {}],
      board: [{ desc: "ZZ 48 ECT DW kraft" }],
    });
    const typed = { "500": 3.217, "1000": 2.85, "total:1000": 2850 };
    const { inputs, lost, check } = move(I, "tray");
    expect(lost).toEqual([]);
    expect(check).toEqual([
      expect.stringContaining('the quote only says "ZZ 48 ECT DW kraft"'),
      expect.stringContaining("it starts on AOpack"),
    ]);
    const run = runQuote("tray", inputs, ctx);
    expect(run.inputs).toMatchObject({
      boxType: "tray-staple",
      L: 16,
      W: 12,
      D: 3,
      board: { wall: "DW" },
      columns: { mode: "qty", values: [500, 1000] },
    });
    const prices = (result: typeof run.result) =>
      priceBreaks(result, typed).map((b) => [b.quantity, b.unitPrice, b.total, b.priceOverride]);
    expect(prices(run.result)).toEqual(prices(customEngine.calc(I, ctx)));
  });

  it("ticks the machines its steps run on, and names the steps the type cannot take", () => {
    const I = custom({
      ops: [
        onCentre("box:guillotine"),
        onCentre("box:aopack"),
        onCentre("wc_stitch"),
        onCentre("machine:ZZBAND", "ZZ trim"),
      ],
    });
    const { inputs, lost, check } = move(I, "tray");
    expect(inputs.machines).toEqual({ guillotine: true, aopack: true, stapling: true });
    expect(lost).toEqual(["Operation: ZZ trim on ZZ band saw"]);
    expect(check).toEqual([]);
    // A speed typed on the quote has nowhere to go: the type runs at its own.
    const timed = custom({ ops: [{ ...onCentre("box:aopack"), runPerHr: 123 }] });
    expect(move(timed, "tray").lost).toEqual([
      "Set-up, speed and crew typed on AOpack: the new type uses the Boxes rates'",
    ]);
  });

  it("carries margins, tooling, extras and freight, and names those it has no place for", () => {
    const I = custom({
      ops: [onCentre("box:aopack")],
      marginPct: 31,
      gpByCol: { q500: 40 },
      wastePct: 12,
      tooling: [
        { desc: "ZZ plates", cost: 80, billing: "separate" },
        { desc: "ZZ jig", cost: 60, billing: "amortize" },
        { desc: "ZZ sample", cost: 45, billing: "absorb" },
      ],
      extras: [{ desc: "ZZ label", cost: 0.05, per: "unit", markup: true }],
      freight: { cost: 90, billing: "separate" },
    });
    const { inputs, lost } = move(I, "tray");
    expect(inputs).toMatchObject({
      gpPct: 31,
      gpByCol: { q500: 40 },
      oneTimeCharges: [
        { label: "ZZ plates", amount: 80 },
        { label: "Freight, per delivery", amount: 90 },
      ],
      priceExtras: [
        { kind: "bought_in", label: "ZZ jig", cost: 60, per: "order", markup: false },
        { kind: "bought_in", label: "ZZ label", cost: 0.05, per: "piece", markup: true },
      ],
    });
    expect(lost).toEqual([
      "Tooling RL absorbs: ZZ sample, $45.00",
      "Waste of 12%: the new type uses the Boxes rates'",
    ]);
    // Freight already in the price stays in it.
    expect(
      move({ ...I, freight: { cost: 90, billing: "include" } }, "tray").inputs.priceExtras,
    ).toContainEqual({ kind: "outside", label: "Freight", cost: 90, per: "order", markup: false });
    // Billed once as before: the same charges, of the same kinds.
    const billed = (result: CalcResult) => result.oneTime.map((o) => [o.kind, o.amount]);
    expect(billed(moved(I, "tray").result)).toEqual(billed(customEngine.calc(I, ctx)));
  });

  it("keeps the sheet, and works a $/sheet out to the $/MSF it is", () => {
    // 48 × 96 is 32 sq ft: $3.20 a sheet is $100/MSF.
    const line = { desc: "Tray", sheetW: 48, sheetL: 96, outs: 4, costPerSheet: 3.2, board: C_SW };
    const I = custom({ board: [line, { desc: "ZZ liner", sheetW: 20, sheetL: 30 }] });
    const { inputs, lost } = move(I, "tray");
    expect(inputs).toMatchObject({
      msfOverride: 100,
      orderSheets: [{ auto: false, sheetW: 48, sheetL: 96, up: 4 }],
    });
    expect(lost).toEqual(["Board line: ZZ liner, 20 × 30 sheet"]);
    expect(moved(I, "tray").inputs.orderSheets[0]).toMatchObject({ sheetW: 48, sheetL: 96, up: 4 });
  });

  it("gives a box its own sheet when the Custom one was only the blank's size", () => {
    const box = { style: "RSC", dims: { L: 20, W: 15, D: 12 }, blank: { w: 27.375, l: 71.75 } };
    const on = (sheetW: number, sheetL: number, outs: number, more = {}) =>
      custom({ ...box, board: [{ desc: "Box", sheetW, sheetL, outs, board: C_SW, ...more }] });
    const was = on(27.375, 71.75, 1);
    expect(move(was, "slotted").check).toContain(
      "The sheet was only the blank's size, 27.375 × 71.75: it is now the size the new type works out.",
    );
    const own = moved(was, "slotted");
    expect(own.inputs.orderSheets[0]).toMatchObject({ auto: true, up: 1 });
    expect(own.result.columns[0]!.orderSheets[0]).toMatchObject({ sheetW: 27.5625, up: 1 });
    expect(own.result.warnings.filter(isSheetTooSmall)).toEqual([]);

    // A sheet of its own stays, with no more out than the box's blank gives one way round.
    const sheetOf = (I: CustomInputs) => moved(I, "slotted").inputs.orderSheets[0];
    const typed = on(80, 120, 4);
    expect(sheetOf(typed)).toMatchObject({ auto: false, sheetW: 80, sheetL: 120, up: 2 });
    expect(move(typed, "slotted").check).toContain("The 80 × 120 sheet is now 2 out, not 4.");
    expect(sheetOf(on(80, 120, 1))).toMatchObject({ up: 1 });
    expect(sheetOf(on(80, 120, 4, { stock: true }))).toMatchObject({ stock: true, up: 2 });
    // One the blank doesn't fit on is kept and said, not swapped for another.
    const small = on(27.5, 80, 1);
    expect(sheetOf(small)).toMatchObject({ auto: false, sheetW: 27.5, sheetL: 80 });
    expect(move(small, "slotted").check).toContain(
      "The new type's blank doesn't fit on the 27.5 × 80 sheet: choose another sheet.",
    );
  });

  it("makes a die-cut tray a roll-over tray on its own die cutter, with its die", () => {
    const I = custom({
      ops: [onCentre("wc_rotary")],
      tooling: [{ desc: "Cutting die", cost: 900, billing: "separate" }],
    });
    expect(moved(I, "diecut").inputs).toMatchObject({
      dcShape: "rotray",
      dcMachine: "rotary",
      L: 16,
      W: 12,
      D: 3,
      die: { cost: 900 },
    });
    // The number of a die on file is the die: nothing is charged for it.
    expect(moved(custom({ dieRef: "ZZ-D1" }), "diecut").inputs.die).toEqual({
      cost: 0,
      number: "ZZ-D1",
    });
    // With a new die charged for as well, the number is the new one's.
    const numbered = custom({
      dieRef: "ZZ-D1",
      tooling: [{ desc: "Cutting die", cost: 900, billing: "separate" }],
    });
    expect(moved(numbered, "diecut").inputs.die).toMatchObject({ number: "ZZ-D1", cost: 900 });
  });

  it("prices flat die-cut work on its blank and says what became of the inside size", () => {
    const I = custom({ style: "Die-cut", blank: { w: 20, l: 30 } });
    const { inputs, lost } = move(I, "diecut");
    expect(inputs).toMatchObject({ dcShape: "flat", L: 30, W: 20, D: 0 });
    expect(lost).toEqual(["Inside size 16 × 12 × 3: flat work is priced on its blank"]);
    const none = move(custom({ style: "Die-cut" }), "diecut");
    expect(none.inputs).toMatchObject({ L: 0, W: 0 });
    expect(none.check).toContain("Enter the blank size from the CAD: the quote has none.");
  });

  it("keeps a die's number out, finished size and trim, on its own sheet or a stock one", () => {
    const line = { desc: "Tray", board: C_SW };
    const dieSheet = { across: 2, along: 3, finishedL: 88, trimW: 1.5, trimL: 1 };
    const quoted = (over: Record<string, unknown>) =>
      custom({
        style: "Die-cut",
        dims: { L: 0, W: 0, D: 0 },
        blank: { w: 20, l: 30 },
        board: [{ ...line, dieSheet, ...over }],
      });
    const own = moved(quoted({}), "diecut");
    expect(own.inputs).toMatchObject({
      padSheet: { mode: "custom" },
      dieSheet: { across: 2, along: 3, finishedW: null, finishedL: 88, trimW: 1.5, trimL: 1 },
    });
    expect(own.result.summary).toContainEqual({
      label: "Sheet size",
      value: '41.5 × 89 in · finished size + 1.5" × 1" trim',
    });
    const stock = moved(quoted({ stock: true, sheetW: 48, sheetL: 96 }), "diecut");
    expect(stock.inputs).toMatchObject({
      padSheet: { mode: "stock", stockW: 48, stockL: 96 },
      dieSheet: { across: 2, along: 3 },
    });
  });

  it("keeps the flap style of a box, and its breaks whatever the type", () => {
    expect(moved(custom({ style: "HSC" }), "slotted").inputs.flaps).toBe("HSC");
    for (const to of QuoteMoveType.literals) {
      const { result } = moved(custom(), to);
      expect(result.columns.map((c) => c.qty)).toEqual([500, 1000]);
    }
  });
});
