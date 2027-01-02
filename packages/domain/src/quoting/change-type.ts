import type { BoardSpec, QuoteMoveType, QuoteTypeId } from "../Quote.ts";
import { defaultBoardSpec } from "./board.ts";
import { dimsText, inchesText, intText, num, r2, r4 } from "./common.ts";
import {
  isFreeTooling,
  MAX_ONE_TIME_CHARGES,
  ONE_TIME_LABEL_MAX,
  oneTimeKind,
} from "./one-time.ts";
import { MAX_PRICE_EXTRAS, PRICE_EXTRA_LABEL_MAX } from "./price-extras.ts";
import { HAND_HOLES_EXTRA, withExtraTick } from "./rate-extras.ts";
import { blankInUse, blanksUp } from "./types/boxes/geometry.ts";
import {
  BOX_STYLES,
  type BoxStyleId,
  boxDefaults,
  boxesRatesOf,
  DIE_CUTTERS,
  type DieCutter,
  type FlapStyle,
  normalizeBoxes,
  strippedByHand,
} from "./types/boxes.ts";
import type { CustomBoardLine, CustomInputs, CustomOp, CustomWorkCentre } from "./types/custom.ts";
import { customDieLayout, customRatesInUse, customSheetIsBlank } from "./types/custom.ts";
import { boxMachineOfCentre } from "./types/custom-centres.ts";
import type { BaseInputs, OneTimeInput, PriceExtra, QuotingContext } from "./types.ts";

/**
 * Moving a Custom quote to the box type it really is (docs/quoting.md, "Changing a quote's
 * type"). The quote stays the same record, so its customer, title, notes, tooling, files and
 * comments stay with it; this maps what the engine reads. Whatever has a counterpart goes across,
 * and the rest is named, so a person sees it before they agree. Nothing is guessed: a figure the
 * quote does not have is left for them to fill in and is listed too.
 */

/** A Custom quote's styles that are a box type of their own, and the type. */
const TYPE_OF_STYLE: Readonly<Record<string, QuoteMoveType>> = {
  Tray: "tray",
  RSC: "slotted",
  HSC: "slotted",
  FOL: "slotted",
  Pad: "pad",
  "Die-cut": "diecut",
};

/** The Custom styles that belong under a quote type; none for the types nothing moves to. */
export const customStylesOf = (type: QuoteTypeId): ReadonlyArray<string> =>
  Object.keys(TYPE_OF_STYLE).filter((style) => TYPE_OF_STYLE[style] === type);

const isDieCutter = (key: string | null): key is DieCutter =>
  (DIE_CUTTERS as ReadonlyArray<string>).includes(key ?? "");

const cutterOf = (op: CustomOp): DieCutter | null => {
  const key = boxMachineOfCentre(op.workcenterId);
  // The Jumbo also slots and prints: a step on it does not say the job is die cut.
  return isDieCutter(key) && key !== "jumbo" ? key : null;
};

/** It has a die, or a step on a die cutter: a tray made this way is priced as die cut. */
const isDieCutJob = (I: CustomInputs): boolean =>
  !!I.dieRef ||
  I.tooling.some((t) => oneTimeKind(t.desc) === "die") ||
  I.ops.some((op) => cutterOf(op) !== null);

/** A lid and a base: two pieces, which no box type prices as one quote. */
const isTelescopic = (I: CustomInputs, title: string): boolean =>
  [title, ...I.board.map((ln) => ln.desc)].some((s) => /\btele(scop|\b)/i.test(s));

/** The type a Custom quote's own words say it is; null when a person has to pick. */
export const suggestedMove = (I: CustomInputs, title: string): QuoteMoveType | null => {
  const type = TYPE_OF_STYLE[I.style];
  if (type === undefined || isTelescopic(I, title)) return null;
  return isDieCutJob(I) ? "diecut" : type;
};

export interface QuoteTypeMove {
  /** The new type's inputs, for its engine to normalize. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** What the new type has no place for, each named. */
  readonly lost: ReadonlyArray<string>;
  /** What came across as a starting figure, or not at all because the quote does not say. */
  readonly check: ReadonlyArray<string>;
}

const money = (v: number) => `$${r2(v).toFixed(2)}`;

const isEmptyLine = (ln: CustomBoardLine) =>
  !ln.desc.trim() &&
  ln.board === null &&
  !(num(ln.costPerSheet) > 0) &&
  !(num(ln.msfOverride) > 0) &&
  !(ln.sheetW > 0 && ln.sheetL > 0);

const lineText = (ln: CustomBoardLine, ctx: QuotingContext): string =>
  [
    ln.desc.trim(),
    ln.board ? ctx.board.label(ln.board) : "",
    ln.sheetW > 0 && ln.sheetL > 0 ? `${dimsText(ln.sheetW, ln.sheetL)} sheet` : "",
    num(ln.costPerSheet) > 0 ? `${money(num(ln.costPerSheet))} a sheet` : "",
  ]
    .filter(Boolean)
    .join(", ") || "no details";

/** Board price: the quote's own $/MSF, worked out from its $/sheet when that is what was typed. */
const msfOf = (ln: CustomBoardLine, lost: Array<string>, check: Array<string>): number | null => {
  // A board typed on the quote carries its own price.
  if (ln.board?.custom) return null;
  const perSheet = num(ln.costPerSheet);
  if (perSheet > 0) {
    const area = (ln.sheetW * ln.sheetL) / 144;
    if (!(area > 0)) {
      lost.push(`Board at ${money(perSheet)} a sheet (no sheet size to work out a $/MSF from)`);
      return null;
    }
    const msf = r4((perSheet / area) * 1000);
    check.push(`Board at ${money(perSheet)} a sheet is now a typed ${money(msf)}/MSF.`);
    return msf;
  }
  return num(ln.msfOverride) > 0 ? num(ln.msfOverride) : null;
};

/**
 * The number out a kept sheet has on a box type, whose blank is a little other than the Custom one
 * and never turns: as many as a stock sheet gives, or the number typed when the sheet gives that.
 */
const upOnBox = (
  to: BoxStyleId,
  ln: CustomBoardLine,
  up: number,
  raw: BaseInputs & Record<string, unknown>,
  ctx: QuotingContext,
  check: Array<string>,
): number => {
  const R = boxesRatesOf(ctx);
  const box = normalizeBoxes(to, raw, R, ctx);
  // The size is asked for when one is missing.
  if (!(box.L > 0 && box.W > 0 && box.D > 0)) return up;
  const gives = blanksUp(blankInUse(box, R), ln.sheetW, ln.sheetL);
  const size = dimsText(ln.sheetW, ln.sheetL);
  if (gives === 0) {
    check.push(`The new type's blank doesn't fit on the ${size} sheet: choose another sheet.`);
    return up;
  }
  const now = ln.stock ? gives : Math.min(up, gives);
  if (now !== up) {
    check.push(`The ${size} sheet is now ${intText(now)} out, not ${intText(up)}.`);
  }
  return now;
};

/** The sheet the first board line is cut from, as the new type keeps it; `raw` is the rest of it. */
const sheetPart = (
  to: QuoteMoveType,
  I: CustomInputs,
  ln: CustomBoardLine | undefined,
  sizes: Sizes,
  raw: BaseInputs & Record<string, unknown>,
  ctx: QuotingContext,
  check: Array<string>,
): Readonly<Record<string, unknown>> => {
  if (!ln || !(ln.sheetW > 0 && ln.sheetL > 0)) return {};
  // These work out a blank of their own, which a sheet made to the Custom one may be too small for.
  const ownBlank = !BOX_STYLES[to].padSheet || sizes.dcShape === "rotray";
  if (ownBlank && ln === I.board[0] && customSheetIsBlank(I)) {
    check.push(
      `The sheet was only the blank's size, ${dimsText(ln.sheetW, ln.sheetL)}: it is now the size the new type works out.`,
    );
    return {};
  }
  const up = Math.max(1, Math.round(ln.outs) || 1);
  const sheet = { auto: false, sheetW: ln.sheetW, sheetL: ln.sheetL, up };
  if (!BOX_STYLES[to].padSheet) {
    return {
      orderSheets: [
        {
          ...sheet,
          up: upOnBox(to, ln, up, raw, ctx, check),
          ...(ln.stock ? { stock: true } : {}),
        },
      ],
    };
  }
  // The number out, finished size and trim, for flat work cut on the quote's own blank.
  const die = sizes.dcShape === "flat" && ln === I.board[0] ? customDieLayout(I) : null;
  if (die && ln.dieSheet) {
    // A Custom quote leaves no gutter between pieces. Where the Boxes rates do, the die keeps the
    // finished size it was quoted at.
    const keep = boxesRatesOf(ctx).dcGutter > 0 && die.out > 1;
    return {
      padSheet: ln.stock
        ? { mode: "stock", stockW: ln.sheetW, stockL: ln.sheetL }
        : { mode: "custom" },
      dieSheet: {
        ...ln.dieSheet,
        ...(keep ? { finishedW: die.finishedW, finishedL: die.finishedL } : {}),
      },
    };
  }
  return {
    orderSheets: [sheet],
    padSheet: ln.stock
      ? { mode: "stock", stockW: ln.sheetW, stockL: ln.sheetL }
      : { mode: "manual" },
  };
};

interface Sizes {
  readonly L: number;
  readonly W: number;
  readonly D: number;
  readonly dcShape?: "flat" | "rotray";
}

/** The size in the new type's terms: inside sizes for a box or tray, the piece for flat work. */
const sizesOf = (
  to: QuoteMoveType,
  I: CustomInputs,
  lost: Array<string>,
  check: Array<string>,
): Sizes => {
  const { L, W, D } = I.dims;
  const inside = L > 0 && W > 0;
  const blankText = I.blank ? `Blank ${inchesText(I.blank.w)} × ${inchesText(I.blank.l)}` : "";
  const loseBlank = () => {
    if (I.blank) lost.push(`${blankText}: the new type works out its own from the size`);
  };
  if (to === "tray" || to === "slotted") {
    loseBlank();
    const missing = [
      ...(L > 0 ? [] : ["length"]),
      ...(W > 0 ? [] : ["width"]),
      ...(D > 0 ? [] : ["depth"]),
    ];
    if (missing.length > 0) check.push(`Enter the ${missing.join(", ")}: the quote has none.`);
    return { L, W, D };
  }
  if (to === "diecut" && I.style === "Tray" && inside && D > 0) {
    loseBlank();
    check.push("Priced as a roll-over tuck tray: change the shape if it locks another way.");
    return { L, W, D, dcShape: "rotray" };
  }
  const shape = to === "diecut" ? { dcShape: "flat" as const } : {};
  const flat = inside && !(D > 0);
  const insideText = inside ? `Inside size ${dimsText(...[L, W, D].filter((x) => x > 0))}` : "";
  if (to === "pad" && inside) {
    loseBlank();
    if (D > 0) lost.push(`Depth ${inchesText(D)}`);
    return { L, W, D: 0 };
  }
  if (I.blank) {
    if (inside && !(flat && L === I.blank.l && W === I.blank.w)) {
      lost.push(`${insideText}: flat work is priced on its blank`);
    }
    return { L: I.blank.l, W: I.blank.w, D: 0, ...shape };
  }
  if (flat) return { L, W, D: 0, ...shape };
  if (inside) lost.push(`${insideText}: flat work is priced on its blank`);
  check.push("Enter the blank size from the CAD: the quote has none.");
  return { L: 0, W: 0, D: 0, ...shape };
};

/** The machines the operations run on that the new type ticks, and the steps it cannot take. */
const machinesOf = (
  to: QuoteMoveType,
  I: CustomInputs,
  ctx: QuotingContext,
  lost: Array<string>,
) => {
  const centres = customRatesInUse(ctx).workcenters;
  const boxes = boxesRatesOf(ctx).machines;
  const offered = BOX_STYLES[to].machineKeys ?? [];
  // A die cut job slotted or printed on the Jumbo as well is cut on its own die cutter.
  const cutElsewhere = I.ops.some((op) => cutterOf(op) !== null);
  const takes = (key: string) =>
    offered.includes(key) ||
    (to === "diecut" && isDieCutter(key) && !(key === "jumbo" && cutElsewhere));
  /** The box machine a work centre is: by its key, else the one on the same RL One machine. */
  const boxKeyOf = (centre: CustomWorkCentre | undefined, key: string): string | null => {
    const direct = key === "wc_stitch" ? "stapling" : boxMachineOfCentre(key);
    if (direct !== null) return takes(direct) ? direct : null;
    const code = centre?.machineCode;
    if (!code) return null;
    const same = boxes.filter((b) => b.machineCode === code && takes(b.key)).map((b) => b.key);
    // The Jumbo is one machine and two rates: plain and printing.
    const wanted = I.print ? "jumboprint" : "jumbo";
    return same.find((k) => k === wanted) ?? same[0] ?? null;
  };
  const machines: Record<string, boolean> = {};
  let cutter: DieCutter | null = null;
  const retimed: Array<string> = [];
  for (const op of I.ops) {
    const centre = centres.find((w) => w.key === op.workcenterId);
    const label = op.desc.trim() || centre?.name || op.workcenterId;
    if (!label) continue;
    const key = boxKeyOf(centre, op.workcenterId);
    if (key === null || (isDieCutter(key) && to === "diecut" && cutter !== null)) {
      const on = centre && centre.name !== label ? ` on ${centre.name}` : "";
      lost.push(`Operation: ${label}${on}`);
      continue;
    }
    if (isDieCutter(key) && to === "diecut") cutter = key;
    else machines[key] = true;
    if (
      op.crew !== null ||
      (centre && (op.setupMin !== centre.defaultSetupMin || op.runPerHr !== centre.defaultRunPerHr))
    ) {
      retimed.push(label);
    }
  }
  if (retimed.length > 0) {
    lost.push(
      `Set-up, speed and crew typed on ${retimed.join(", ")}: the new type uses the Boxes rates'`,
    );
  }
  return { machines, cutter };
};

const machineLabels = (machines: Readonly<Record<string, boolean>>, ctx: QuotingContext) =>
  boxesRatesOf(ctx)
    .machines.filter((m) => machines[m.key])
    .map((m) => m.label);

/** Tooling and extras as the charges and extras every quote type takes. */
const chargesOf = (
  to: QuoteMoveType,
  I: CustomInputs,
  lost: Array<string>,
): {
  readonly die: Readonly<Record<string, unknown>> | null;
  readonly oneTimeCharges: ReadonlyArray<OneTimeInput>;
  readonly priceExtras: ReadonlyArray<PriceExtra>;
} => {
  const oneTime: Array<OneTimeInput> = [...(I.oneTimeCharges ?? [])];
  const extras: Array<PriceExtra> = [...(I.priceExtras ?? [])];
  let die: Readonly<Record<string, unknown>> | null = null;
  const says = (t: CustomInputs["tooling"][number]) => ({
    ...(t.toConfirm ? { toConfirm: true as const } : {}),
    ...(t.status ? { status: t.status } : {}),
  });
  const addExtra = (extra: PriceExtra, name: string) => {
    if (extras.length < MAX_PRICE_EXTRAS && extra.cost >= 0) {
      extras.push({ ...extra, label: extra.label.slice(0, PRICE_EXTRA_LABEL_MAX) });
    } else lost.push(name);
  };
  for (const t of I.tooling) {
    const label = t.desc.trim() || "Tooling";
    if (!(t.cost > 0) && !t.toConfirm && !t.status && !t.desc.trim()) continue;
    if (t.billing === "separate") {
      // The quote's die number is the die's, the new one charged for as much as one on file.
      if (to === "diecut" && oneTimeKind(label) === "die" && die === null) {
        die = { cost: t.cost, number: I.dieRef ?? "", ...says(t) };
      } else if (oneTime.length < MAX_ONE_TIME_CHARGES) {
        oneTime.push({ label: label.slice(0, ONE_TIME_LABEL_MAX), amount: t.cost, ...says(t) });
      } else lost.push(`Tooling: ${label}, ${money(t.cost)}`);
    } else if (isFreeTooling(t.status) || !(t.cost > 0)) {
      lost.push(`Tooling: ${label}, nothing charged`);
    } else if (t.billing === "amortize") {
      addExtra(
        { kind: "bought_in", label, cost: t.cost, per: "order", markup: false },
        `Tooling in the price: ${label}, ${money(t.cost)}`,
      );
    } else lost.push(`Tooling RL absorbs: ${label}, ${money(t.cost)}`);
  }
  for (const x of I.extras) {
    const label = x.desc.trim();
    if (!label && x.cost === 0) continue;
    addExtra(
      {
        kind: "bought_in",
        label: label || "Extra",
        cost: x.cost,
        per: x.per === "job" ? "order" : "piece",
        markup: x.markup,
      },
      `Extra: ${label || "unnamed"}, ${money(x.cost)} per ${x.per}`,
    );
  }
  if (I.freight.cost > 0) {
    if (I.freight.billing === "include") {
      addExtra(
        {
          kind: "outside",
          label: "Freight",
          cost: I.freight.cost,
          per: "order",
          markup: false,
        },
        `Freight in the price, ${money(I.freight.cost)}`,
      );
    } else if (oneTime.length < MAX_ONE_TIME_CHARGES) {
      // Its own words make it a freight charge on the order, as it is on a Custom quote.
      oneTime.push({ label: "Freight, per delivery", amount: I.freight.cost });
    } else lost.push(`Freight billed separately, ${money(I.freight.cost)} per delivery`);
  }
  return { die, oneTimeCharges: oneTime, priceExtras: extras };
};

/** What the first board line says the board is, for a line whose board nobody picked. */
const startingBoard = (ln: CustomBoardLine | undefined): BoardSpec =>
  defaultBoardSpec(/\bDW\b|\bdouble/i.test(ln?.desc ?? "") ? "DW" : "SW");

/**
 * A Custom quote's inputs as `to`'s. `columns` are the breaks it is priced at now: the quote goes
 * across by quantity, so the prices typed on them (which follow the quantity) stay where they are.
 */
export const moveCustomQuote = (
  I: CustomInputs,
  to: QuoteMoveType,
  columns: ReadonlyArray<{ readonly key: string; readonly qty: number }>,
  title: string,
  ctx: QuotingContext,
): QuoteTypeMove => {
  const lost: Array<string> = [];
  const check: Array<string> = [];
  const R = customRatesInUse(ctx);
  // The fields every quote type has go across as they are; the rest are mapped one by one.
  const {
    columns: _columns,
    style,
    dims: _dims,
    blank: _blank,
    print,
    dieRef,
    handHoles,
    board,
    ops: _ops,
    extras: _extras,
    tooling: _tooling,
    freight: _freight,
    wastePct,
    marginPct,
    overheadPct,
    gpByCol,
    piecesPerPallet,
    rateExtras,
    oneTimeCharges: _oneTime,
    priceExtras: _priceExtras,
    setupFigures: _figures,
    jobPrint: _jobPrint,
    ...shared
  } = I;

  const breaks = columns.filter((c) => c.qty > 0);
  if (isTelescopic(I, title)) {
    check.push("It reads as telescopic: a lid and a base are two pieces, and this prices one.");
  }
  if (TYPE_OF_STYLE[style] !== to && !(to === "diecut" && style === "Tray") && style !== "Custom") {
    lost.push(`Style "${style}"`);
  }

  const sizes = sizesOf(to, I, lost, check);

  // Board: the first line that says anything; the new type is one board.
  const lines = board.filter((ln) => !isEmptyLine(ln));
  const [first, ...more] = lines;
  const picked = first?.board ?? startingBoard(first);
  if (!first?.board) {
    check.push(
      `Pick the board: ${first?.desc.trim() ? `the quote only says "${first.desc.trim()}"` : "the quote has none"}, and it starts on ${ctx.board.label(picked)}.`,
    );
  }
  if (first && first.piecesPerUnit !== 1) {
    lost.push(`${intText(first.piecesPerUnit)} pieces of board to a unit`);
  }
  for (const ln of more) lost.push(`Board line: ${lineText(ln, ctx)}`);
  const msfOverride = first ? msfOf(first, lost, check) : null;

  // Machines: those the operations run on, else the ones a new quote of the type starts with.
  const { machines, cutter } = machinesOf(to, I, ctx, lost);
  const prints = print !== undefined;
  if (to === "diecut") {
    if (cutter === null) {
      check.push("Pick the die cutter: the quote names none, and it starts on the rotary.");
    }
  } else {
    if (Object.keys(machines).length === 0) {
      Object.assign(machines, boxDefaults(to, ctx).machines, { jumboprint: false });
      if (prints) machines.jumboprint = true;
      check.push(
        `Check the machines: the quote names none, and it starts on ${machineLabels(machines, ctx).join(" and ")}.`,
      );
    } else if (prints && !machines.jumboprint) {
      machines.jumboprint = true;
      check.push("Jumbo printing is ticked, as the quote is printed.");
    }
  }
  const dcMachine = cutter ?? "rotary";
  const dcPrinted = prints && !strippedByHand(dcMachine);
  if (to === "diecut" && prints && !dcPrinted) {
    lost.push(`Printing in ${print.inks.length} colours: that die cutter prints nothing`);
  }

  const charges = chargesOf(to, I, lost);
  const die = charges.die ?? (dieRef ? { cost: 0, number: dieRef } : null);
  if (to !== "diecut" && dieRef) lost.push(`Cutting die ${dieRef}`);
  if (to === "diecut" && die === null) {
    check.push("Enter the die: its cost, or the number of the one on file.");
  }

  if (wastePct !== null && wastePct !== R.defaultWastePct) {
    lost.push(`Waste of ${wastePct}%: the new type uses the Boxes rates'`);
  }
  if (overheadPct !== null) lost.push(`Overhead of ${overheadPct}% on labour`);

  const gpByQty = Object.fromEntries(
    breaks.flatMap((c): ReadonlyArray<readonly [string, number]> => {
      const gp = gpByCol?.[c.key];
      return gp === undefined ? [] : [[`q${Math.round(c.qty)}`, gp]];
    }),
  );
  const flaps: FlapStyle = style === "HSC" || style === "FOL" ? style : "RSC";

  const raw: BaseInputs & Record<string, unknown> = {
    ...shared,
    columns: {
      mode: "qty",
      values: breaks.length > 0 ? breaks.map((c) => Math.round(c.qty)) : I.columns.values,
    },
    gpPct: marginPct ?? R.defaultMarginPct,
    ...(Object.keys(gpByQty).length > 0 ? { gpByCol: gpByQty } : {}),
    dimsAre: "ID",
    ...sizes,
    ...(to === "slotted" ? { flaps } : {}),
    board: picked,
    msfOverride,
    machines,
    ...(prints ? { print: { colours: print.inks.length, inks: print.inks } } : {}),
    ...(to === "diecut" ? { dcMachine, dcPrinted, die: die ?? { cost: 0, number: "" } } : {}),
    ...(piecesPerPallet ? { freight: { perPallet: piecesPerPallet } } : {}),
    ...(charges.oneTimeCharges.length > 0 ? { oneTimeCharges: charges.oneTimeCharges } : {}),
    ...(charges.priceExtras.length > 0 ? { priceExtras: charges.priceExtras } : {}),
  };
  // Each type keeps its ticked extras in its own place.
  const ticks = new Set([...(rateExtras ?? []), ...(handHoles ? [HAND_HOLES_EXTRA] : [])]);
  let inputs: typeof raw = { ...raw, ...sheetPart(to, I, first, sizes, raw, ctx, check) };
  for (const key of ticks) inputs = withExtraTick(to, inputs, key, true);
  if (
    ticks.has(HAND_HOLES_EXTRA) &&
    BOX_STYLES[to].extras &&
    !machines.jumbo &&
    !machines.jumboprint
  ) {
    check.push("Hand holes are priced only when a Jumbo is ticked.");
  }
  return { inputs, lost, check };
};
