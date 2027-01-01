import { CUSTOMER_BOARD_TEXT } from "../../board.ts";
import { inchesText, intText, num, sheetOrder } from "../../common.ts";
import { isFreeTooling } from "../../one-time.ts";
import { COUNT_AND_BAND, extraFloorNotes, suppliedBoardNote } from "../../route-notes.ts";
import type {
  CalcColumn,
  OrderSheet,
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
  isDw,
  pricesPrint,
  type ScoreLayout,
  strippedByHand,
} from "./geometry.ts";
import { applyStyle, type BoxesInputs, type CuttingDie, difficultyOf } from "./inputs.ts";
import { coloursLabel, coloursText, inkNamesText, printColours } from "./print.ts";
import type { BoxesRates } from "./rates.ts";
import { boxPallet, loadText, perPalletText, shipsText } from "./shipping.ts";

/** What the quote is, in words (rl-erp `describe`). */
export const describeBoxes = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): QuoteDescription => {
  const boardLabel = inputs.rollStock?.material.trim() ?? ctx.board.label(inputs.board);
  const g = boxGeometry(inputs, R, ctx.settings, boardLabel);
  const inp = g.inp;
  const st = BOX_STYLES[inp.style];
  const bt = boxType(inp.boxType);
  const hasD = bt.uses !== "LW";
  const typed = hasD ? [inp.L, inp.W, inp.D] : [inp.L, inp.W];
  const name =
    inp.style === "slotted"
      ? `${isDw(inp) ? "DW" : "SW"} ${FLAP_STYLES[inp.flaps].label}`
      : inp.style === "diecut" && inp.dcShape === "flat"
        ? "Die-cut blank"
        : bt.label;
  const lines: Array<string> = [];
  let title = `${name} ${typed.map(inchesText).join(" × ")}`;
  let dims: QuoteDescription["dims"] = { length: inp.L, width: inp.W, depth: hasD ? inp.D : 0 };
  let dimsAre: QuoteDescription["dimsAre"] = null;
  if (g.dims) {
    const id = g.dims.id;
    const od = g.dims.od;
    title = `${name} ${[id.L, id.W, id.D].map(inchesText).join(" × ")} ID`;
    lines.push(
      `${name} · ${[id.L, id.W, id.D].map(inchesText).join(" × ")} in ID (outside ${[od.L, od.W, od.D].map(inchesText).join(" × ")})`,
    );
    dims = { length: id.L, width: id.W, depth: id.D };
    dimsAre = "ID";
  } else {
    lines.push(
      `${name} · ${typed.map(inchesText).join(" × ")} in ${hasD ? "(L × W × D)" : "(L × W)"}`,
    );
  }
  const dieCut = st.dieCut || inp.rollStock?.cut === "die";
  if (dieCut) {
    lines.push(`${DIE_CUTTER_LABELS[inp.dcMachine]} die cut`);
  }
  if (g.blanks > 1) lines.push("Made in two pieces, joined");
  lines.push(`Board: ${boardLabel}${inp.boardSupplied ? ", supplied by you" : ""}`);
  const priced = pricesPrint(inp);
  const colours = printColours(inp.print);
  const inks = inp.print.inks;
  const coverage = `${num(inp.print.coverage)}% coverage`;
  const printedText = inkNamesText(inks)
    ? `Printed ${coloursText(colours, inks)} (${coverage})`
    : `Printed ${coloursText(colours)}, ${coverage}`;
  if (st.dieCut) {
    if (inp.dcPrinted && !strippedByHand(inp.dcMachine)) lines.push(printedText);
    if (inp.machines.gluing) lines.push("Glued");
  } else if (inp.machines.jumboprint) {
    lines.push(priced ? printedText : "Printed");
  }
  if (dieCut && isExistingDie(inp.die)) lines.push("Uses your existing cutting die");
  // The sheet we buy and how many come out of it are ours, not the customer's: the quote's
  // Sheets to order shows them to staff, and the copy leaves them off.
  if (st.extras) {
    const ex = Object.keys(R.extras)
      .filter((k) => inp.extras[k])
      .map((k) => (R.extras[k]?.label ?? k).toLowerCase());
    if (ex.length) lines.push(`With ${ex.join(", ")}`);
  }
  const note = inp.scoreNote.trim();
  if (note && (g.dims || inp.style === "pad")) {
    lines.push(`${inp.style === "pad" ? "Scores / slots" : "Extra scores"}: ${note}`);
  }
  if (inp.style === "pad" && inp.band) lines.push("Counted and banded");
  const closed = boxPacking(inp, 0, 0);
  // As the spec counts them (boxesToSpec): a die cut box prints on its cutter, else on the Jumbo.
  const printed = st.dieCut
    ? inp.dcPrinted && !strippedByHand(inp.dcMachine)
    : !!inp.machines.jumboprint;
  return {
    title,
    dims,
    dimsAre,
    lines,
    boardLabel,
    colours: printed ? (priced ? colours : 1) : 0,
    ...(printed && priced && inks ? { inks } : {}),
    ...(closed.closure === "glue" ? { join: "Glued" } : {}),
    ...(closed.closure === "stitch" ? { join: "Stitched" } : {}),
  };
};

/**
 * The order a box job runs on the floor (rl-erp round 22 `ROUTE` in boxpad `toJob`): cut and
 * print first, glue last. A machine not listed goes after them, in rate-table order.
 */
export const BOX_ROUTE_ORDER: ReadonlyArray<string> = [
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

const routeIndex = (key: string) => {
  const i = BOX_ROUTE_ORDER.indexOf(key);
  return i < 0 ? BOX_ROUTE_ORDER.length : i;
};

/** The job note about the die: whose it is, or that one has to be made. */
export const dieNote = (die: CuttingDie): string => {
  const { number, status, toConfirm } = die;
  const named = number ? `${number}, ` : "";
  return status === "customer"
    ? `Die: ${named}the customer's own, to come from them`
    : isExistingDie(die) || (number && isFreeTooling(status))
      ? `Die: ${number}`
      : isFreeTooling(status)
        ? "Die: on file, its number still to be entered"
        : `Die: ${named}new die needed${num(die.cost) > 0 && !toConfirm ? ` (quoted ${money(num(die.cost))})` : ""}`;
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
  opts: { readonly autoPallet?: boolean } = {},
): SpecDraft => {
  const inp = applyStyle(inputs, R);
  const st = BOX_STYLES[inp.style];
  const boardLabel = ctx.board.label(inp.board);
  const g = boxGeometry(inp, R, ctx.settings, boardLabel);
  const d = describeBoxes(inp, R, ctx);
  const qty = num(column.qty);
  const small =
    column.key === "small" || (inp.columns.mode === "qty" && qty * g.sqftBox < R.smallSqft);
  const useSmall = small && g.smallLine !== null;
  const diff = difficultyOf(inp);
  const colours = pricesPrint(inp) ? printColours(inp.print) : 0;
  const inks = pricesPrint(inp) ? inp.print.inks : undefined;
  const byHand = strippedByHand(inp.dcMachine);
  const dcPrinted = st.dieCut && inp.dcPrinted && !byHand;
  const M = quoteMachines(inp, R, ctx.settings);

  // Route: each ticked machine in floor order (rl-erp round 22: cut / print first, glue last),
  // the stripping step right after its die cutter.
  const route: Array<SpecRouteDraft> = [];
  for (const m of [...M].sort((a, b) => routeIndex(a.key) - routeIndex(b.key))) {
    if (!inp.machines[m.key]) continue;
    const cutter = st.dieCut && m.key === inp.dcMachine;
    const setupX = small ? num(m.smallSetupX) || 1 : 1;
    let label =
      m.label +
      (m.key === "gluing" ? ` (difficulty ${diff})` : "") +
      (m.key === "tbd" ? ": to be decided" : "");
    if (m.key === "jumboprint" && colours) label += `: ${coloursLabel(colours, inks)}`;
    if (cutter) {
      label = `${m.label.replace(" die cutter", "")} die cut${dcPrinted ? `: ${coloursLabel(colours, inks)}` : ""}`;
    }
    route.push({
      machineKey: m.key,
      label,
      setupMinutes: Math.round(num(m.setupHrs) * 60 * setupX * 10) / 10,
      // Boxes an hour: a box of two sheets runs two blanks.
      runPerHour: cutter
        ? num(m.pcsPerHr)
        : Math.round((num(m.pcsPerHr) / (m.key === "gluing" ? diff : 1) / g.blanks) * 100) / 100,
      basis: cutter || m.basis === "sheet" ? "sheets" : "pieces",
      operators: 1,
      machineCode: m.machineCode ?? null,
    });
    if (cutter && byHand && inp.stripDiff > 0) {
      route.push({
        machineKey: "stripping",
        label: `Hand strip waste (difficulty ${inp.stripDiff})`,
        setupMinutes: 0,
        runPerHour: 1000,
        basis: "sheets",
        operators: 1,
        machineCode: R.stripMachineCode ?? null,
      });
    }
  }

  // Sheets to order, with the corrugator scores (order only, never on the quote).
  const line = useSmall && g.smallLine ? g.smallLine : g.orderLine;
  const sl = g.scores;
  const note = inp.scoreNote.trim();
  const perBlank = !(line.key === "blank" && !g.customSheet) || useSmall;
  const scoreParts = [
    sl
      ? `${scoreText(sl)}${perBlank ? ` (per ${inchesText(sl.width)} × ${inchesText(sl.length)} blank)` : ""}`
      : null,
    note ? `extra scores: ${note}` : null,
  ].filter((x): x is string => x !== null);
  const os: OrderSheet = sheetOrder(
    { ...line, ...(scoreParts.length ? { scores: scoreParts.join(" · ") } : {}) },
    qty,
  );

  const notes: Array<string> = [];
  notes.push(
    `${st.title}: ${d.lines[0] ?? ""}`,
    `Board: ${boardLabel || "—"}${inp.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`,
  );
  if (g.blanks > 1) notes.push(`Each ${st.one} is joined from ${g.blanks} blanks`);
  if (st.dieCut) notes.push("Final die layout and number up come from the ArtiosCAD drawing");
  if (st.padSheet) {
    const lay = g.layout;
    const ol = g.orderLine;
    if (lay?.die) notes.push(dieSheetNote(lay.die));
    else
      notes.push(
        `Cut ${intText(ol.up)} up${lay && lay.up === ol.up ? ` (${lay.cols} × ${lay.rows})` : ""} from ${inchesText(ol.sheetW)} × ${inchesText(ol.sheetL)} ${
          inp.padSheet.mode === "custom"
            ? "custom sheet, no trim"
            : inp.padSheet.mode === "stock" && lay
              ? `stock sheet, trim ${lay.trimPct.toFixed(1)}%`
              : "sheet"
        }`,
      );
  }
  if (sl) {
    notes.push(
      `Blank to order ${inchesText(sl.width)} × ${inchesText(sl.length)} in · corrugator scores ${scoreText(sl)}`,
      sl.manual
        ? `Cross scores (set on the quote): ${sl.panels.map(inchesText).join(" | ")} in${
            sl.reverse.length > 0 ? ` · reverse score lines ${sl.reverse.join(", ")}` : ""
          }`
        : `Slotter panels: ${sl.panels.map(inchesText).join(" | ")} in (${sl.panelsAre})`,
    );
  }
  const setByHand = g.blank.manual;
  notes.push(
    `Blank ${inchesText(g.blank.w)} × ${inchesText(g.blank.l)} in${
      setByHand
        ? ` (set by hand on the quote; calculated ${inchesText(setByHand.w)} × ${inchesText(setByHand.l)})`
        : ""
    } · ${g.sqftBlank.toFixed(3)} sq ft${
      useSmall && g.smallLine
        ? ` · small run on ${inchesText(g.smallLine.sheetW)} × ${inchesText(g.smallLine.sheetL)} sheet, ${g.smallLine.up} per sheet`
        : ""
    }`,
  );
  if (os.sheets > 0) {
    notes.push(
      `${inp.boardSupplied ? "The customer sends" : "Order"}: ${intText(os.sheets)} sheets ${orderLineText(line)} ${os.oversPct > 0 ? ` (${intText(os.sheetsNet)} + ${os.oversPct}% overs)` : ""}${
        os.scores ? ` · scored ${os.scores}` : ""
      }`,
    );
  }
  if (note)
    notes.push(
      `${inp.style === "pad" ? "Scores / slots" : "Extra scores"} (tell the sheet supplier): ${note}`,
    );
  if (st.dieCut) {
    notes.push(dieNote(inp.die));
  }
  // The quantity per pallet in use: typed, else worked out from the pallet pattern.
  const pallet = boxPallet(inp, g.blank, R, { auto: opts.autoPallet !== false });
  const perPallet = Math.round(pallet.perPallet);
  if (perPallet > 0 && opts.autoPallet !== false) {
    notes.push(
      `Pallet: ${perPalletText(pallet)} · ${shipsText(pallet)} · load ${loadText(pallet)}`,
    );
  }
  if (num(inp.freight.truck) > 0) {
    notes.push(
      `Freight: truck ${money(num(inp.freight.truck))} · ${intText(perPallet)} per pallet · ${pallet.truck.pallets} pallets/truck`,
    );
  }

  const styleName =
    inp.style === "slotted"
      ? FLAP_STYLES[inp.flaps].label
      : inp.style === "diecut" && inp.dcShape === "flat"
        ? "Die cut"
        : boxType(inp.boxType).style;
  const printed = st.dieCut ? dcPrinted : !!inp.machines.jumboprint;

  // The sheet the job's blanks are ordered on (rl-erp `toJob` materials) and how they sit on
  // it: pads and die cut use the sheet layout's columns × rows (rl-erp "28 up (4 × 7)"). The
  // spec is the regular job, so a small run's actual sheet stays in the notes.
  const ol = g.orderLine;
  const lay = g.layout;
  const laidOut = st.padSheet && lay !== null && lay.up > 0 && lay.up === ol.up;
  const onStock = cutFromStock(inp);
  // On a stock sheet the blank keeps its direction, so the flutes run the way it was quoted.
  const across = onStock ? Math.floor(ol.sheetW / g.blank.w + 1e-9) : 0;
  const along = onStock ? Math.floor(ol.sheetL / g.blank.l + 1e-9) : 0;
  const orderedSheet =
    ol.sheetW > 0 && ol.sheetL > 0
      ? {
          widthIn: ol.sheetW,
          lengthIn: ol.sheetL,
          custom: !(onStock || (laidOut && inp.padSheet.mode === "stock")),
        }
      : undefined;
  // A slotted box or sleeve is joined on its glue tab; pads, trays, wraps and die cuts have none.
  const tabbed = hasJoint(inp, g.blank);
  const glueFlapIn = tabbed ? Math.max(0, num(inp.glueTab)) : 0;
  return {
    style: styleName,
    description: [d.title, ...d.lines.slice(1)].join(", "),
    lengthIn: d.dims?.length ?? 0,
    widthIn: d.dims?.width ?? 0,
    depthIn: d.dims?.depth ?? 0,
    blankWidthIn: g.blank.w,
    blankLengthIn: g.blank.l,
    ...(g.blank.manual ? { blankManual: true } : {}),
    numberUp: g.orderLine.up,
    ...(laidOut && lay
      ? { layout: { across: lay.cols, along: lay.rows, turned: lay.turned } }
      : onStock && across * along === ol.up
        ? { layout: { across, along, turned: false } }
        : {}),
    ...(orderedSheet ? { orderedSheet } : {}),
    ...(laidOut && lay?.die ? specDieSize(lay.die) : {}),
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
    ...(g.blanks > 1 || inp.boxType === "two-piece" ? { piecesPerUnit: g.blanks } : {}),
    route,
    sheets: [os],
    jobNotes: notes,
    ...floorNotesOf(inp, sl, g.blanks, boardLabel, R),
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
    ...(printed ? { printMethod: "flexo" as const } : {}),
    ...(st.padSheet && inp.padSheet.mode === "stock" && g.layout
      ? { stockSheet: { w: inp.padSheet.stockW, l: inp.padSheet.stockL } }
      : onStock
        ? { stockSheet: { w: ol.sheetW, l: ol.sheetL } }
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
  const notes = [
    ...(inp.boardSupplied ? [suppliedBoardNote(boardLabel)] : []),
    ...(note ? [`${inp.style === "pad" ? "Scores / slots" : "Extra scores"}: ${note}`] : []),
    ...(BOX_STYLES[inp.style].extras
      ? extraFloorNotes((key) => inp.extras[key] === true, R.extras)
      : []),
    ...(inp.style === "pad" && inp.band ? [COUNT_AND_BAND] : []),
    ...(inp.boxType === "two-piece" && sl && blanks === 1
      ? [
          `Two pieces on one blank: cut apart at ${inchesText(sl.length / 2)} in, two pieces to a box`,
        ]
      : []),
  ];
  return notes.length > 0 ? { floorNotes: notes } : {};
};

/**
 * The joint, closure, pallet and bundle quantities and die the box quote holds. Pads and flat die-cut
 * blanks have no joint; a box glued or stapled on the quote is closed that way.
 */
const boxPacking = (inp: BoxesInputs, perPallet: number, bundleQty: number): Partial<SpecDraft> => {
  const st = BOX_STYLES[inp.style];
  const flat = st.padSheet || (st.dieCut && inp.dcShape === "flat");
  const glued = !!inp.machines.gluing;
  const stitched = !!inp.machines.stapling;
  return {
    ...(flat ? { joint: "none" as const, closure: "none" as const } : {}),
    ...(!flat && glued ? { closure: "glue" as const } : {}),
    ...(!flat && !glued && stitched ? { closure: "stitch" as const } : {}),
    ...(perPallet > 0 ? { palletQty: perPallet } : {}),
    ...(bundleQty > 0 ? { bundleQty } : {}),
    ...(st.dieCut && inp.die.number ? { dieRef: inp.die.number } : {}),
    // The extra is for hand holes cut out; cut and creased ones or slits are set on the item.
    ...(st.extras && inp.extras.handholes ? { handHoles: "full_cut" as const } : {}),
  };
};
