import {
  type BoardCombination,
  boardToIssue,
  type DocketType,
  fluteMismatch,
  type JobSheet,
  type JobSheetKitComponent,
  withOverage,
} from "@rl-one/domain";
import { BOUGHT_TO_SIZE, type BoardLiner, gradeLiner } from "@rl-one/domain/quoting";
import { formatInteger } from "@/lib/format";
import { sizeInches } from "@/lib/units";

/**
 * What a docket says and draws, worked out from the job without React: its title, the
 * product's shape (which decides the drawings), the board's liner and the glue tab check.
 * The browser's docket (job-sheet-document.tsx, docket-drawings.tsx) and the PDF
 * (pdf/job-sheet-pdf.tsx) both use these.
 */

/** What the finished product looks like, which decides the drawings. */
export type ProductShape = "box" | "tray" | "flat" | "partition";

export const productShape = (sheet: JobSheet, docket: DocketType): ProductShape => {
  if (docket === "partition") return "partition";
  if (sheet.depth16ths <= 0) return "flat";
  if (/tray/i.test(`${sheet.styleDescription} ${sheet.description}`)) return "tray";
  return "box";
};

/**
 * The liner a job's board has outside: as its own linerboard combination says (a white top
 * ordered on a grade that names none), else as its grade's words do.
 */
export const boardLiner = (
  board: {
    readonly grade: string;
    readonly boardCombination?: BoardCombination | null | undefined;
  } | null,
): BoardLiner | null => {
  if (!board) return null;
  const outside = board.boardCombination?.plies[0]?.paper;
  if (outside === "white" || outside === "mottled") return "white";
  if (outside === "coated") return "coated";
  return gradeLiner(board.grade);
};

/** Chipboard and other solid board: no flute, so no liner either ("40pt chipboard"). */
export const isSolidBoard = (board: {
  readonly grade: string;
  readonly fluteCode: string | null;
}): boolean => !board.fluteCode && /chip|\d\s*pt\b|\bpoint\b/i.test(board.grade);

export const docketLabel: Record<DocketType, string> = {
  box: "Box docket",
  laminated: "Laminated docket",
  labour: "Labour docket",
  pad_die_cut: "Pad / die cut docket",
  partition: "Partition docket",
};

/**
 * The item's own board a job on too few stock sheets also takes: "1,015 sheets of 40 × 60″,
 * 2 out, ECT 32 C".
 */
export const restBoardText = (rest: NonNullable<NonNullable<JobSheet["board"]>["rest"]>) =>
  `${formatInteger(rest.sheets)} ${rest.sheets === 1 ? "sheet" : "sheets"}${
    rest.sheetDeckle16ths > 0
      ? ` of ${sizeInches([rest.sheetDeckle16ths, rest.sheetChop16ths])}`
      : ""
  }${rest.numberUp > 1 ? `, ${rest.numberUp} out` : ""}, ${rest.grade}${
    rest.fluteCode ? ` · ${rest.fluteCode} flute` : ""
  }`;

/**
 * The stock sheets to take for the job, with the overage, and how: "+5% at issue"; when its own
 * board is ordered for the rest, "100 from stock + 5% = 105, and 50 of its own board". Component 2
 * counts with the stock sheets, as the issue dialog counts it.
 */
export const toIssueOf = (
  board: NonNullable<JobSheet["board"]>,
  second: JobSheet["secondComponent"],
  overagePct: number,
): { readonly sheets: number; readonly how: string } => {
  const stock = board.sheetsRequired + (second?.sheetsRequired ?? 0);
  const rest = board.rest?.sheets ?? 0;
  return {
    sheets: boardToIssue(stock + rest, rest, overagePct),
    how:
      rest > 0
        ? `${formatInteger(stock)} from stock + ${overagePct}% = ${formatInteger(withOverage(stock, overagePct))}, and ${formatInteger(rest)} of its own board`
        : `+${overagePct}% at issue`,
  };
};

export { docketTypes } from "@rl-one/domain/literals";

/**
 * The order's instructions as a job's notes give them; empty when the item's special
 * requirements say the same already (an item and an order made from one quote).
 */
export const orderNote = (sheet: Pick<JobSheet, "orderInstructions" | "specialRequirements">) => {
  const said = new Set(sheet.specialRequirements.split("\n").map((line) => line.trim()));
  const rest = sheet.orderInstructions
    .split("\n")
    .filter((line) => !said.has(line.trim()))
    .join("\n")
    .trim();
  return rest === "" ? "" : `Order: ${rest}`;
};

/** Where a kit's component comes from: "Job 1002 · 500 in stock at A1". */
export const componentSource = (c: JobSheetKitComponent) =>
  [
    ...c.woNos.map((n) => `Job ${n}`),
    ...c.poNos.map((n) => `PO ${n}`),
    c.onHandQty > 0
      ? `${formatInteger(c.onHandQty)} in stock${c.locations.length > 0 ? ` at ${c.locations.join(", ")}` : ""}`
      : "",
  ]
    .filter((text) => text !== "")
    .join(" · ") || (c.boughtIn ? "To buy" : "Used, or not started");

/** The order the job is for: its line's, its kit's, else what it is made for. */
export const ourOrderText = (sheet: JobSheet) =>
  sheet.orderNo !== null
    ? `${sheet.orderNo}/${sheet.lineNo}`
    : sheet.kitOf?.orderNo
      ? `${sheet.kitOf.orderNo}/${sheet.kitOf.lineNo ?? ""}`
      : sheet.sample
        ? `Sample ${sheet.sample.sampleNo}`
        : "Stock";

/** A kit: it lists its parts, or its style is the old system's kit style ("100 KIT"). */
export const isKit = (sheet: JobSheet) =>
  (sheet.kitComponents?.length ?? 0) > 0 || /\bkit\b/i.test(sheet.styleDescription);

/** Chipboard has no flutes, whatever flute its style was filed under in the old system. */
export const isChipboard = (sheet: JobSheet) =>
  /\bchip(board)?\b/i.test(sheet.board?.grade ?? `${sheet.styleDescription} ${sheet.description}`);

/** What the board is, after the product's name: its flute, or that it is chipboard. */
export const fluteText = (sheet: JobSheet) =>
  isKit(sheet)
    ? ""
    : isChipboard(sheet)
      ? "Chipboard, no flutes"
      : sheet.fluteCode
        ? `${sheet.fluteCode} flute`
        : "";

/**
 * The docket's title: a die-cut job says so whichever docket it prints on. A kit is put together,
 * not cut, and one layer of a laminated kit is not a laminated box.
 */
export const docketTitle = (docket: DocketType, sheet: JobSheet) => {
  if (docket === "pad_die_cut" && isKit(sheet)) return "Kit docket";
  if (docket === "laminated" && sheet.kitOf) return "Laminated · One layer";
  if (!sheet.dieCut) return docket === "pad_die_cut" ? "Pad docket" : docketLabel[docket];
  return docket === "pad_die_cut" ? "Die cut docket" : `Die cut · ${docketLabel[docket]}`;
};

/** The outside process that names no work of its own (`reference_codes`, OTHER). */
const OTHER_OUTSIDE_WORK = "Other outside work";

/**
 * What each step of the route does, by its number. A partition's long and short pieces are cut
 * in two steps on one machine, long first (the quote's order), and the machine's operation is
 * the same for both or blank: they are told apart by the pieces. A supplier's step stands on one of
 * our machines until it is brought in-house, and what that machine does is not the work: it is
 * said only when nothing else says what the supplier does.
 */
export const operationTexts = (
  sheet: Pick<JobSheet, "operations" | "partition">,
): ReadonlyMap<number, string> => {
  const pieces = sheet.partition?.pieces ?? [];
  return new Map(
    sheet.operations.map((op) => {
      const named = op.outsideProcess !== null && op.outsideProcess !== OTHER_OUTSIDE_WORK;
      const does = named ? "" : op.operationDescription || op.operationCode || "";
      const same = sheet.operations.filter(
        (o) => o.outsideProcess === null && o.machineCode === op.machineCode,
      );
      const piece =
        pieces.length === 2 && same.length === 2 && op.outsideProcess === null
          ? pieces[same.indexOf(op)]?.label
          : undefined;
      // A machine with no operation of its own (a packing table) says what it is.
      const text =
        [does, piece].filter(Boolean).join(" · ") ||
        (op.outsideProcess === null ? op.machineDescription : "Done by a supplier");
      return [op.seq, text || "—"];
    }),
  );
};

/**
 * The band under the heading of a product made of several of the blank drawn: a two-piece box, or
 * a flat piece laminated from two sheets.
 */
export const twoPieceBand = (sheet: JobSheet, docket: DocketType) => {
  const n = sheet.piecesPerBox;
  return docket === "laminated" && sheet.depth16ths <= 0
    ? {
        label: "Laminated",
        note: `Each finished piece is ${n} of the sheet drawn below, glued face to face.`,
        each: "Sheets per piece",
        toMake: "Sheets to cut",
        units: "Finished pieces",
      }
    : {
        label: "Two piece",
        note: `Each box is ${n} of the piece drawn below, glued at the corners.`,
        each: "Pieces per box",
        toMake: "Pieces to make",
        units: "Boxes",
      };
};

/** The PRINTED band's instruction: the print comes from the CAD, and what to check against it. */
export const printBandNote = (sheet: JobSheet) =>
  `See the CAD for the print. Check the ${
    sheet.crossScores16ths.length > 0 || sheet.millScores16ths.length > 0
      ? "scores match"
      : "blank size matches"
  } the CAD before running or the print won't line up.`;

/** The item's style is one flute and the board the job runs on another; null when they agree. */
export const sheetFluteMismatch = (sheet: Pick<JobSheet, "fluteCode" | "styleFluteCode">) =>
  fluteMismatch({ style: sheet.styleFluteCode, board: sheet.fluteCode });

/**
 * A slotted box whose glue tab joins a length panel: RL Packaging puts it on the smaller
 * width panel (glue tab | W | L | W | L, or glue tab | W | L on one piece of a two-piece box),
 * so an older spec scored the other way is flagged rather than redrawn.
 */
export const glueTabOnLength = (sheet: JobSheet) => {
  const cross = sheet.crossScores16ths;
  if (sheet.dieCut || cross.length !== (sheet.piecesPerBox === 2 ? 3 : 5)) return false;
  const [tab = 0, first = 0, second = 0] = cross;
  return tab < Math.min(...cross.slice(1)) && first > second;
};

/** A piece bought cut to size has no machine step on purpose. */
export const arrivesCut = (made: { readonly jobNotes: string }) =>
  made.jobNotes.includes(BOUGHT_TO_SIZE);

export const ARRIVES_CUT_TEXT = "Nothing to run: it arrives cut to size.";

/** What the route says when the job has no steps: a layer bought cut to size needs none. */
export const noStepsText = (sheet: Pick<JobSheet, "jobNotes">) =>
  arrivesCut(sheet)
    ? ARRIVES_CUT_TEXT
    : "No steps on file: the job can't be planned or booked. Ask the office before making it.";

/** What the Board box says when the item has no board. */
export const noBoardText = (sheet: JobSheet) =>
  isKit(sheet)
    ? "Made from its components: each has its own board and job sheet."
    : "No board on the item.";

export const NO_KIT_PARTS_TEXT = "No parts on file: ask the office what goes in this kit.";
export const NOT_KNOWN_SHEETS_TEXT = "Not known: no pieces on file";
