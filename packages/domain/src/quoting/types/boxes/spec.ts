import { CUSTOMER_BOARD_TEXT } from "../../board.ts";
import { dimsText, inchesText, intText, num, sheetOrder } from "../../common.ts";
import { isFreeTooling } from "../../one-time.ts";
import { COUNT_AND_BAND, extraFloorNotes, suppliedBoardNote } from "../../route-notes.ts";
import type {
  CalcColumn,
  QuoteDescription,
  QuotingContext,
  SpecDraft,
  SpecRouteDraft,
} from "../../types.ts";
import {
  boxGeometry,
  isExistingDie,
  money,
  orderLineText,
  quoteMachines,
  scoreText,
} from "./calc.ts";
import { dieSheetNote, specDieSize } from "./die-sheet.ts";
import {
  BOX_STYLES,
  boxType,
  cutFromStock,
  DIE_CUTTER_LABELS,
  FLAP_STYLES,
  hasJoint,
  isBanded,
  isDw,
  isPrinted,
  pricesPrint,
  type ScoreLayout,
  strippedByHand,
} from "./geometry.ts";
import { type BoxesInputs, type CuttingDie, difficultyOf } from "./inputs.ts";
import { coloursLabel, coloursText, inkNamesText, printColours } from "./print.ts";
import type { BoxesRates, MachineCost } from "./rates.ts";
import { boxPallet, palletText } from "./shipping.ts";

/** What the quote's note on scores is called. */
const noteName = (inp: BoxesInputs) => (inp.style === "pad" ? "Scores / slots" : "Extra scores");

/** What the quote is, in words (rl-erp `describe`). */
export const describeBoxes = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): QuoteDescription => {
  const boardLabel = inputs.rollStock?.material.trim() ?? ctx.board.label(inputs.board);
  const { inp, dims, blanks } = boxGeometry(inputs, R, ctx.settings, boardLabel);
  const st = BOX_STYLES[inp.style];
  const type = boxType(inp.boxType);
  const hasD = type.uses !== "LW";
  const name =
    inp.style === "slotted"
      ? `${isDw(inp) ? "DW" : "SW"} ${FLAP_STYLES[inp.flaps].label}`
      : inp.style === "diecut" && inp.dcShape === "flat"
        ? "Die-cut blank"
        : type.label;
  const { L, W, D } = dims?.id ?? inp;
  const size = hasD ? dimsText(L, W, D) : dimsText(L, W);
  const od = dims?.od;
  const dieCut = st.dieCut || inp.rollStock?.cut === "die";
  const printed = isPrinted(inp);
  const priced = pricesPrint(inp);
  const colours = printColours(inp.print);
  const { inks } = inp.print;
  const coverage = `${num(inp.print.coverage)}% coverage`;
  const extras = Object.entries(st.extras ? R.extras : {})
    .filter(([k]) => inp.extras[k])
    .map(([k, x]) => (x.label ?? k).toLowerCase());
  const note = inp.scoreNote.trim();
  const { closure } = boxPacking(inp, 0, 0);
  return {
    title: `${name} ${size}${dims ? " ID" : ""}`,
    dims: { length: L, width: W, depth: hasD ? D : 0 },
    dimsAre: dims ? "ID" : null,
    // The sheet we buy and how many come out of it are ours, not the customer's: the quote's
    // Sheets to order shows them to staff, and the copy leaves them off.
    lines: [
      od
        ? `${name} · ${size} in ID (outside ${dimsText(od.L, od.W, od.D)})`
        : `${name} · ${size} in ${hasD ? "(L × W × D)" : "(L × W)"}`,
      dieCut ? `${DIE_CUTTER_LABELS[inp.dcMachine]} die cut` : "",
      blanks > 1 ? "Made in two pieces, joined" : "",
      `Board: ${boardLabel}${inp.boardSupplied ? ", supplied by you" : ""}`,
      !printed
        ? ""
        : !priced
          ? "Printed"
          : inkNamesText(inks)
            ? `Printed ${coloursText(colours, inks)} (${coverage})`
            : `Printed ${coloursText(colours)}, ${coverage}`,
      st.dieCut && inp.machines.gluing ? "Glued" : "",
      dieCut && isExistingDie(inp.die) ? "Uses your existing cutting die" : "",
      extras.length ? `With ${extras.join(", ")}` : "",
      note && (dims || inp.style === "pad") ? `${noteName(inp)}: ${note}` : "",
      isBanded(inp) ? "Counted and banded" : "",
    ].filter(Boolean),
    boardLabel,
    colours: printed ? (priced ? colours : 1) : 0,
    ...(printed && priced && inks ? { inks } : {}),
    ...(closure === "glue" ? { join: "Glued" } : {}),
    ...(closure === "stitch" ? { join: "Stitched" } : {}),
  };
};

/**
 * The order a box job runs on the floor (rl-erp `ROUTE` in boxpad `toJob`): cut and print first,
 * glue last. A machine not listed goes after them, in rate-table order.
 */
const ROUTE_ORDER = [
  "sheeter",
  "guillotine",
  "slitter",
  "aopack",
  "jumbo",
  "jumboprint",
  "rotary",
  "flatbed",
  "handfed",
  "laminator",
  "stapling",
  "gluing",
  "tbd",
];

const routeIndex = ({ key }: MachineCost) => {
  const i = ROUTE_ORDER.indexOf(key);
  return i < 0 ? ROUTE_ORDER.length : i;
};

/** A machine's step on the job's route; a small run's set-up takes longer. */
export const routeStep = (
  m: MachineCost,
  label: string,
  basis: SpecRouteDraft["basis"],
  small: boolean,
  runPerHour = num(m.pcsPerHr),
): SpecRouteDraft => ({
  machineKey: m.key,
  label,
  setupMinutes: Math.round(num(m.setupHrs) * 60 * (small ? num(m.smallSetupX) || 1 : 1) * 10) / 10,
  runPerHour,
  basis,
  operators: 1,
  machineCode: m.machineCode ?? null,
});

export const stripStep = (inp: BoxesInputs, R: BoxesRates): SpecRouteDraft => ({
  machineKey: "stripping",
  label: `Hand strip waste (difficulty ${inp.stripDiff})`,
  setupMinutes: 0,
  runPerHour: 1000,
  basis: "sheets",
  operators: 1,
  machineCode: R.stripMachineCode ?? null,
});

/** The job note about the die: whose it is, or that one has to be made. */
export const dieNote = (die: CuttingDie): string => {
  const { number, status, toConfirm } = die;
  const named = number ? `${number}, ` : "";
  if (status === "customer") return `Die: ${named}the customer's own, to come from them`;
  if (isExistingDie(die) || (number && isFreeTooling(status))) return `Die: ${number}`;
  if (isFreeTooling(status)) return "Die: on file, its number still to be entered";
  const cost = num(die.cost);
  return `Die: ${named}new die needed${cost > 0 && !toConfirm ? ` (quoted ${money(cost)})` : ""}`;
};

/**
 * The spec and job a won quote becomes, for one priced column (rl-erp `toJob`). Without
 * `autoPallet` (a laminated box's pieces) the pallet quantity is only what was typed.
 */
export const boxesToSpec = (
  inputs: BoxesInputs,
  column: CalcColumn,
  R: BoxesRates,
  ctx: QuotingContext,
  { autoPallet = true }: { readonly autoPallet?: boolean } = {},
): SpecDraft => {
  const boardLabel = ctx.board.label(inputs.board);
  const g = boxGeometry(inputs, R, ctx.settings, boardLabel);
  const { inp, blank, blanks, orderLine, layout: lay, scores: sl } = g;
  const st = BOX_STYLES[inp.style];
  const d = describeBoxes(inp, R, ctx);
  const qty = num(column.qty);
  const small =
    column.key === "small" || (inp.columns.mode === "qty" && qty * g.sqftBox < R.smallSqft);
  const smallLine = small ? g.smallLine : null;
  const diff = difficultyOf(inp);
  const printed = isPrinted(inp);
  const priced = pricesPrint(inp);
  const colours = priced ? printColours(inp.print) : 0;
  const inks = priced ? inp.print.inks : undefined;
  const printLabel = coloursLabel(colours, inks);

  const route: Array<SpecRouteDraft> = [];
  const ticked = quoteMachines(inp, R, ctx.settings).filter((m) => inp.machines[m.key]);
  for (const m of ticked.toSorted((a, b) => routeIndex(a) - routeIndex(b))) {
    if (st.dieCut && m.key === inp.dcMachine) {
      const label = `${m.label.replace(" die cutter", "")} die cut${printed ? `: ${printLabel}` : ""}`;
      route.push(routeStep(m, label, "sheets", small));
      if (strippedByHand(inp.dcMachine) && inp.stripDiff > 0) route.push(stripStep(inp, R));
      continue;
    }
    const gluing = m.key === "gluing";
    const label =
      m.label +
      (gluing ? ` (difficulty ${diff})` : "") +
      (m.key === "tbd" ? ": to be decided" : "") +
      (m.key === "jumboprint" && colours ? `: ${printLabel}` : "");
    // Boxes an hour: a box of two sheets runs two blanks.
    const perHour = Math.round((num(m.pcsPerHr) / (gluing ? diff : 1) / blanks) * 100) / 100;
    route.push(routeStep(m, label, m.basis === "sheet" ? "sheets" : "pieces", small, perHour));
  }

  // Sheets to order, with the corrugator scores (order only, never on the quote).
  const line = smallLine ?? orderLine;
  const note = inp.scoreNote.trim();
  const blankText = sl ? dimsText(sl.width, sl.length) : "";
  const scores = [
    sl ? `${scoreText(sl)}${smallLine || g.customSheet ? ` (per ${blankText} blank)` : ""}` : "",
    note ? `extra scores: ${note}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const os = sheetOrder({ ...line, ...(scores ? { scores } : {}) }, qty);

  const pallet = boxPallet(inp, blank, R, { auto: autoPallet });
  const perPallet = Math.round(pallet.perPallet);
  const truck = num(inp.freight.truck);
  const sheetText = dimsText(orderLine.sheetW, orderLine.sheetL);
  const jobNotes = [
    `${st.title}: ${d.lines[0] ?? ""}`,
    `Board: ${boardLabel || "—"}${inp.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`,
    blanks > 1 ? `Each ${st.one} is joined from ${blanks} blanks` : "",
    st.dieCut ? "Final die layout and number up come from the ArtiosCAD drawing" : "",
    lay?.die
      ? dieSheetNote(lay.die)
      : st.padSheet
        ? `Cut ${intText(orderLine.up)} up${lay && lay.up === orderLine.up ? ` (${lay.cols} × ${lay.rows})` : ""} from ${sheetText} ${
            inp.padSheet.mode === "custom"
              ? "custom sheet, no trim"
              : lay
                ? `stock sheet, trim ${lay.trimPct.toFixed(1)}%`
                : "sheet"
          }`
        : "",
    ...(sl
      ? [
          `Blank to order ${blankText} in · corrugator scores ${scoreText(sl)}`,
          sl.manual
            ? `Cross scores (set on the quote): ${sl.panels.map(inchesText).join(" | ")} in${
                sl.reverse.length > 0 ? ` · reverse score lines ${sl.reverse.join(", ")}` : ""
              }`
            : `Slotter panels: ${sl.panels.map(inchesText).join(" | ")} in (${sl.panelsAre})`,
        ]
      : []),
    `Blank ${dimsText(blank.w, blank.l)} in${
      blank.manual
        ? ` (set by hand on the quote; calculated ${dimsText(blank.manual.w, blank.manual.l)})`
        : ""
    } · ${g.sqftBlank.toFixed(3)} sq ft${
      smallLine
        ? ` · small run on ${dimsText(smallLine.sheetW, smallLine.sheetL)} sheet, ${smallLine.up} per sheet`
        : ""
    }`,
    os.sheets > 0
      ? `${inp.boardSupplied ? "The customer sends" : "Order"}: ${intText(os.sheets)} sheets ${orderLineText(line)} ${os.oversPct > 0 ? ` (${intText(os.sheetsNet)} + ${os.oversPct}% overs)` : ""}${
          scores ? ` · scored ${scores}` : ""
        }`
      : "",
    note ? `${noteName(inp)} (tell the sheet supplier): ${note}` : "",
    st.dieCut ? dieNote(inp.die) : "",
    perPallet > 0 && autoPallet ? `Pallet: ${palletText(pallet)}` : "",
    truck > 0
      ? `Freight: truck ${money(truck)} · ${intText(perPallet)} per pallet · ${pallet.truck.pallets} pallets/truck`
      : "",
  ].filter(Boolean);

  // The sheet the job's blanks are ordered on (rl-erp `toJob` materials) and how they sit on
  // it: pads and die cut use the sheet layout's columns × rows (rl-erp "28 up (4 × 7)"). The
  // spec is the regular job, so a small run's actual sheet stays in the notes.
  const { sheetW, sheetL, up } = orderLine;
  const laid = lay && lay.up > 0 && lay.up === up ? lay : null;
  const onStock = cutFromStock(inp);
  // On a stock sheet the blank keeps its direction, so the flutes run the way it was quoted.
  const across = onStock ? Math.floor(sheetW / blank.w + 1e-9) : 0;
  const along = onStock ? Math.floor(sheetL / blank.l + 1e-9) : 0;
  const { mode, stockW, stockL } = inp.padSheet;
  const padStock = st.padSheet && mode === "stock";
  const glueFlapIn = hasJoint(inp, blank) ? num(inp.glueTab) : 0;
  return {
    style:
      inp.style === "slotted"
        ? FLAP_STYLES[inp.flaps].label
        : inp.style === "diecut" && inp.dcShape === "flat"
          ? "Die cut"
          : boxType(inp.boxType).style,
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: d.dims?.length ?? 0,
    widthIn: d.dims?.width ?? 0,
    depthIn: d.dims?.depth ?? 0,
    blankWidthIn: blank.w,
    blankLengthIn: blank.l,
    ...(blank.manual ? { blankManual: true } : {}),
    numberUp: up,
    ...(laid
      ? { layout: { across: laid.cols, along: laid.rows, turned: laid.turned } }
      : onStock && across * along === up
        ? { layout: { across, along, turned: false } }
        : {}),
    ...(sheetW > 0 && sheetL > 0
      ? {
          orderedSheet: {
            widthIn: sheetW,
            lengthIn: sheetL,
            custom: !(onStock || (laid && padStock)),
          },
        }
      : {}),
    ...(laid?.die ? specDieSize(laid.die) : {}),
    ...(glueFlapIn > 0 ? { glueFlapIn } : {}),
    dieCut: st.dieCut,
    printed,
    colours: printed ? Math.max(1, colours) : 0,
    ...(printed && inks ? { inks } : {}),
    board: inp.boardSupplied ? null : inp.board,
    ...(inp.boardSupplied ? { suppliedBoard: inp.board } : {}),
    boardLabel,
    // A two piece box's blank is both its pieces unless it is quoted on two sheets, so the item
    // says one: its style's own count would order the board twice.
    ...(blanks > 1 || inp.boxType === "two-piece" ? { piecesPerUnit: blanks } : {}),
    route,
    sheets: [os],
    jobNotes,
    ...floorNotesOf(inp, sl, blanks, boardLabel, R),
    ...(sl
      ? {
          scores: {
            mill: sl.corrugator,
            cross: sl.panels.filter((p) => p > 0),
            ...(sl.manual ? { manual: true, reverse: sl.reverse } : {}),
          },
        }
      : {}),
    ...boxPacking(inp, perPallet, pallet.bundleQty),
    ...(printed ? { printMethod: "flexo" } : {}),
    ...(padStock
      ? { stockSheet: { w: stockW, l: stockL } }
      : onStock
        ? { stockSheet: { w: sheetW, l: sheetL } }
        : {}),
  };
};

/** What the floor has to be told that the drawing and the route do not say. */
const floorNotesOf = (
  inp: BoxesInputs,
  sl: ScoreLayout | null,
  blanks: number,
  boardLabel: string,
  R: BoxesRates,
): Pick<SpecDraft, "floorNotes"> => {
  const note = inp.scoreNote.trim();
  const floorNotes = [
    ...(inp.boardSupplied ? [suppliedBoardNote(boardLabel)] : []),
    ...(note ? [`${noteName(inp)}: ${note}`] : []),
    ...(BOX_STYLES[inp.style].extras
      ? extraFloorNotes((key) => inp.extras[key] === true, R.extras)
      : []),
    ...(isBanded(inp) ? [COUNT_AND_BAND] : []),
    ...(inp.boxType === "two-piece" && sl && blanks === 1
      ? [
          `Two pieces on one blank: cut apart at ${inchesText(sl.length / 2)} in, two pieces to a box`,
        ]
      : []),
  ];
  return floorNotes.length > 0 ? { floorNotes } : {};
};

/**
 * The joint, closure, pallet and bundle quantities and die the box quote holds. Pads and flat die-cut
 * blanks have no joint; a box glued or stapled on the quote is closed that way.
 */
const boxPacking = (inp: BoxesInputs, perPallet: number, bundleQty: number): Partial<SpecDraft> => {
  const st = BOX_STYLES[inp.style];
  const flat = st.padSheet;
  const closure = inp.machines.gluing ? "glue" : inp.machines.stapling ? "stitch" : undefined;
  return {
    ...(flat ? { joint: "none", closure: "none" } : closure ? { closure } : {}),
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(bundleQty > 0 ? { bundleQty } : {}),
    ...(st.dieCut && inp.die.number ? { dieRef: inp.die.number } : {}),
    // The extra is for hand holes cut out; cut and creased ones or slits are set on the item.
    ...(st.extras && inp.extras.handholes ? { handHoles: "full_cut" } : {}),
  };
};
