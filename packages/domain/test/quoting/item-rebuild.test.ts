import { describe, expect, it } from "vitest";
import type { BoardPricer } from "../../src/quoting/board.ts";
import { DEFAULT_SETTINGS } from "../../src/quoting/common.ts";
import { QUOTE_ENGINES } from "../../src/quoting/index.ts";
import {
  cellsNamed,
  costingAsItemIs,
  type ItemRebuildFacts,
  rebuildTypeOf,
  seedItemRebuild,
} from "../../src/quoting/item-rebuild.ts";
import type { BoxesInputs } from "../../src/quoting/types/boxes/inputs.ts";
import type { CustomInputs } from "../../src/quoting/types/custom.ts";
import type { PartitionInputs } from "../../src/quoting/types/partition.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/** What a quote is filled in with from an old item: made-up items on the placeholder rates. */

const ctx: QuotingContext = {
  settings: DEFAULT_SETTINGS,
  savedRates: () => undefined,
  board: {
    books: [],
    resolve: () => {
      throw new Error("not priced here");
    },
    compare: () => [],
    label: () => "",
    grades: () => [],
    flutes: () => [],
    upgrades: () => [],
  } as unknown as BoardPricer,
  today: "2026-12-30",
};

const facts = (patch: Partial<ItemRebuildFacts>): ItemRebuildFacts => ({
  blankLayout: "rsc",
  dimsMode: "calculated",
  lengthIn: 3,
  widthIn: 3,
  depthIn: 10,
  glueFlapIn: 0,
  blankWidthIn: 3,
  blankLengthIn: 3,
  fluteCode: "C",
  grade: "ECT32 C",
  gradeFlute: "C",
  bookCode: null,
  printed: false,
  colours: 0,
  dieRef: "",
  numberUp: 1,
  sheetWidthIn: 0,
  sheetLengthIn: 0,
  routeMachineCodes: [],
  quantities: [2000, 1000, 1000],
  words: [],
  description: "ZZ partition",
  styleNo: null,
  styleText: "",
  dieCut: false,
  innerSleeve: false,
  innerGrade: null,
  innerFlute: null,
  partition: null,
  handHoles: false,
  palletQty: 0,
  bundleQty: 0,
  ...patch,
});

const partition = (patch: Partial<ItemRebuildFacts>) => {
  const { inputs, notes } = seedItemRebuild("partition", facts(patch), QUOTE_ENGINES, ctx);
  return { inputs: inputs as unknown as PartitionInputs, notes: notes.join("\n") };
};

describe("cellsNamed", () => {
  it.each([
    ["ZZ 12 cell insert", { cells: 12, by: null }],
    ["ZZ 6pk divider", { cells: 6, by: null }],
    ["3 x 4 cells", { cells: 12, by: [3, 4] }],
    ["24 Cell - 4 x 6", { cells: 24, by: [4, 6] }],
    // A size beside a count is not how the cells are laid out.
    ["12 cell 9 x 7", { cells: 12, by: null }],
    ["ZZ partition 12 x 10", null],
    ["1 cell", null],
  ])("reads %j", (text, cells) => {
    expect(cellsNamed([text])).toEqual(cells);
  });
});

describe("rebuildTypeOf", () => {
  it("tells partitions and die cuts by style or name, and keeps what an item was quoted as", () => {
    expect(rebuildTypeOf(facts({ description: "ZZ insert", styleNo: "0933" }), null)).toBe(
      "partition",
    );
    expect(rebuildTypeOf(facts({}), null)).toBe("partition");
    expect(rebuildTypeOf(facts({ description: "ZZ tray", dieCut: true }), null)).toBe("diecut");
    expect(rebuildTypeOf(facts({ description: "ZZ box" }), null)).toBe("slotted");
    expect(rebuildTypeOf(facts({}), "custom")).toBe("custom");
  });

  // RL's own 201 and 901 are "keyed by hand" in Setup, so every one of them opened as specialty.
  it.each([
    ["201", {}, "slotted"],
    ["0201", {}, "slotted"],
    ["901", {}, "pad"],
    // A pad ticked die cut is still a pad, unless a die is named to cut it.
    ["901", { dieCut: true }, "pad"],
    ["901", { dieCut: true, dieRef: "ZZ-D1" }, "diecut"],
    ["TRAY", {}, "tray"],
    ["299", {}, "specialty"],
  ] as const)("reads style %s keyed by hand (%o) as %s", (styleNo, patch, type) => {
    const old = facts({
      description: "ZZ item",
      styleNo,
      blankLayout: null,
      dimsMode: "manual",
      ...patch,
    });
    expect(rebuildTypeOf(old, null)).toBe(type);
    if (type !== "diecut") expect(rebuildTypeOf(old, "specialty")).toBe(type);
  });
});

describe("a costing of an item changed by hand since", () => {
  const engine = QUOTE_ENGINES.diecut;
  /** Two out of a die 24 × 20 on a sheet with no trim. */
  const costed = engine.normalize(
    {
      ...engine.defaults(ctx),
      W: 12,
      L: 20,
      padSheet: { mode: "custom" },
      dieSheet: { across: 2, along: 1, finishedW: null, finishedL: null, trimW: 0, trimL: 0 },
    },
    ctx,
  );
  const item = facts({
    description: "ZZ die cut",
    dieCut: true,
    blankLayout: null,
    dimsMode: "manual",
    blankWidthIn: 12,
    blankLengthIn: 20,
    numberUp: 2,
    numberOut: [2, 1],
    sheetWidthIn: 24,
    sheetLengthIn: 20,
    dieSize: { widthIn: 24, lengthIn: 20, trimWidthIn: 0, trimLengthIn: 0 },
  });
  const now = (patch: Partial<ItemRebuildFacts>) =>
    costingAsItemIs("diecut", costed, { ...item, ...patch }, QUOTE_ENGINES, ctx);

  it("is the costing's own while nothing differs", () => {
    expect(now({})).toEqual({ inputs: costed, notes: [] });
  });

  it("takes the sheet and trim from the item, and says each old and new", () => {
    const { inputs, notes } = now({
      sheetWidthIn: 25,
      sheetLengthIn: 21,
      dieSize: { widthIn: 24, lengthIn: 20, trimWidthIn: 1, trimLengthIn: 1 },
      // Contradicts a die that holds two: the costing's number out stays.
      numberUp: 1,
      numberOut: [1, 1],
    });
    const quote = inputs as unknown as BoxesInputs;
    expect(quote.dieSheet).toMatchObject({ across: 2, along: 1, trimW: 1, trimL: 1 });
    expect(quote.orderSheets[0]).toMatchObject({ sheetW: 25, sheetL: 21, up: 2 });
    expect(notes.join()).toContain("sheet 24 × 20 → 25 × 21; trim 0 × 0 → 1 × 1");
  });

  it("does so for a box ordered on a bigger sheet than it was costed on", () => {
    const slotted = QUOTE_ENGINES.slotted;
    const box = slotted.normalize({ ...slotted.defaults(ctx), L: 12, W: 9, D: 10 }, ctx);
    const { inputs, notes } = costingAsItemIs(
      "slotted",
      box,
      facts({ lengthIn: 12, widthIn: 9, depthIn: 11, sheetWidthIn: 50, sheetLengthIn: 48 }),
      QUOTE_ENGINES,
      ctx,
    );
    expect(inputs).toMatchObject({ D: 11, orderSheets: [{ auto: false, sheetW: 50, sheetL: 48 }] });
    expect(notes.join()).toContain("size 12 × 9 × 10 → 12 × 9 × 11");
  });
});

describe("a partition's quote from an old item", () => {
  it("takes a cell-sized item as one cell, and quotes the whole partition", () => {
    const { inputs, notes } = partition({ words: ["ZZ 12 cell"] });
    expect(inputs).toMatchObject({ cellType: "12 cell - 3 x 4", H: 10, material: "board" });
    // Four and three cells of 3", and the pieces between them.
    expect(inputs.L).toBeGreaterThan(12);
    expect(inputs.L).toBeLessThan(13.5);
    expect(inputs.W).toBeGreaterThan(9);
    expect(inputs.W).toBeLessThan(10);
    expect(notes).toContain("is one cell");
    expect(notes).toContain("not how they are laid out");
    expect(inputs.columns.values).toEqual([1000, 2000]);
  });

  it("takes a box-sized item as the whole partition", () => {
    const { inputs, notes } = partition({ words: ["3 x 4 cells"], lengthIn: 12, widthIn: 10 });
    expect(inputs).toMatchObject({ L: 12, W: 10, cellType: "12 cell - 3 x 4" });
    expect(notes).toContain("taken as the whole partition's");
  });

  it("makes up no cells when the item names none, and says so", () => {
    const { inputs, notes } = partition({});
    expect(inputs).toMatchObject({ cellType: "custom", custom: { long: 0, short: 0 } });
    expect(notes).toContain("does not say how many cells");
  });
});

describe("a die cut's quote from an old item with only a guillotine step", () => {
  it("starts on a die cutter and asks for it to be checked", () => {
    const { inputs, notes } = seedItemRebuild(
      "diecut",
      facts({
        description: "ZZ tray",
        dieCut: true,
        blankWidthIn: 20,
        blankLengthIn: 30,
        routeMachineCodes: ["ZZSLIT"],
        palletQty: 400,
        handHoles: true,
      }),
      QUOTE_ENGINES,
      ctx,
    );
    expect(inputs).toMatchObject({ L: 30, W: 20, dcMachine: "rotary" });
    expect((inputs as unknown as { freight: { perPallet: number } }).freight.perPallet).toBe(400);
    expect(notes.join("\n")).toContain("names no machine this quote prices");
    expect(notes.join("\n")).toContain("hand holes");
  });
});

describe("the board of an old item", () => {
  const tray = (patch: Partial<ItemRebuildFacts>) => {
    const { inputs, notes } = seedItemRebuild(
      "diecut",
      facts({
        description: "ZZ tray",
        dieCut: true,
        blankWidthIn: 20,
        blankLengthIn: 30,
        ...patch,
      }),
      QUOTE_ENGINES,
      ctx,
    );
    return { board: (inputs as unknown as BoxesInputs).board, notes: notes.join("\n") };
  };

  it("takes the flute from the board, not the style, and says when they disagree", () => {
    const { board, notes } = tray({ grade: "ECT 48", gradeFlute: "BC", fluteCode: "D" });
    expect(board).toMatchObject({ flute: "BC", wall: "DW", grade: "ECT48" });
    expect(notes).toContain("is BC flute but its style is D flute");
    // The grade's own words name it as well as the material's flute does.
    expect(tray({ grade: "ECT 32 B", gradeFlute: null, fluteCode: "C" }).board.flute).toBe("B");
    // A board that names no flute has the style's, and there is nothing to disagree.
    const plain = tray({ grade: "ECT 32", gradeFlute: null, fluteCode: "B" });
    expect(plain.board.flute).toBe("B");
    expect(plain.notes).not.toContain("its style is");
  });

  it.each([
    ["ECT 44 C-28.7500 x66.2500", "ECT44", "C"],
    ["ECT 23 B-48.0000 x80.0000", "ECT23", "B"],
    ["ECT 32 B White 48 x 80", "ECT32", "B"],
  ])("reads the grade of %j, a stock sheet named with its size", (grade, key, flute) => {
    const { board, notes } = tray({ grade, gradeFlute: null, fluteCode: null });
    expect(board).toMatchObject({ grade: key, flute });
    expect(notes).not.toContain("does not read");
  });

  it("names the board it can't read, and says what is filled in is not it", () => {
    const { board, notes } = tray({ grade: "ECT 44 C WRA", gradeFlute: "C", fluteCode: "B" });
    expect(board).toMatchObject({ grade: "ECT32", flute: "C" });
    expect(notes).toContain('"ECT 44 C WRA"');
    expect(notes).toContain("C flute 32 ECT is filled in and is not the item's");
    const custom = seedItemRebuild("custom", facts({ grade: "ZZ SBS" }), QUOTE_ENGINES, ctx);
    expect(custom.notes.join("\n")).toContain('"ZZ SBS"');
  });

  it("gives a Custom quote the item's own machines and style", () => {
    const shop = {
      ...ctx,
      machines: [
        { code: "ZZHAND", description: "ZZ Hand Die Cutter" },
        { code: "ZZGLUE", description: "ZZ Gluer" },
      ].map((m) => ({
        ...m,
        labourRate: 30,
        variableRate: 0,
        fixedRate: 0,
        operators: 1,
        setupMinutes: 20,
        runSpeed: 400,
      })),
    } as unknown as QuotingContext;
    const item = facts({
      styleText: "Telescopic Base & Lid",
      routeMachineCodes: ["ZZHAND", "ZZGLUE"],
    });
    const steps = ({ inputs }: { readonly inputs: unknown }) =>
      (inputs as CustomInputs).ops.map((op) => [op.desc, op.setupMin, op.runPerHr]);
    const seeded = seedItemRebuild("custom", item, QUOTE_ENGINES, shop);
    expect(steps(seeded)).toEqual([
      ["ZZ Hand Die Cutter", 20, 400],
      ["ZZ Gluer", 20, 400],
    ]);

    // Its old costing named neither step: they keep their times and take the route's machines.
    const nameless = { desc: "", basis: "units", boardIdx: null, crew: null, workcenterId: "" };
    const costed = QUOTE_ENGINES.custom.normalize(
      {
        ...QUOTE_ENGINES.custom.defaults(shop),
        style: "One-piece tray",
        ops: [
          { ...nameless, setupMin: 7, runPerHr: 90 },
          { ...nameless, setupMin: 0, runPerHr: 0 },
        ],
      },
      shop,
    );
    const now = costingAsItemIs("custom", costed, item, QUOTE_ENGINES, shop);
    expect(steps(now)).toEqual([
      ["ZZ Hand Die Cutter", 7, 90],
      ["ZZ Gluer", 20, 400],
    ]);
    expect(now.inputs).toMatchObject({ style: "Telescopic Base & Lid" });
    expect(now.notes.join()).toContain("machines from its route: ZZ Hand Die Cutter, ZZ Gluer");
    // Filled in as the item is, there is nothing to say the second time.
    expect(costingAsItemIs("custom", now.inputs, item, QUOTE_ENGINES, shop).notes).toEqual([]);
  });
});
