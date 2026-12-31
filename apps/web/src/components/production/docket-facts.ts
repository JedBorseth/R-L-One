import {
  type DocketType,
  fluteMismatch,
  type JobSheet,
  type JobSheetKitComponent,
} from "@rl-one/domain";
import { type BoardLiner, gradeLiner } from "@rl-one/domain/quoting";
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

export const boardLiner = (board: { readonly grade: string } | null): BoardLiner | null =>
  board ? gradeLiner(board.grade) : null;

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

export { docketTypes } from "@rl-one/domain/literals";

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

/** The docket's title: a die-cut job says so whichever docket it prints on. */
export const docketTitle = (docket: DocketType, sheet: Pick<JobSheet, "dieCut">) => {
  if (!sheet.dieCut) return docket === "pad_die_cut" ? "Pad docket" : docketLabel[docket];
  return docket === "pad_die_cut" ? "Die cut docket" : `Die cut · ${docketLabel[docket]}`;
};

/**
 * What each step of the route does, by its number. A partition's long and short pieces are cut
 * in two steps on one machine, long first (the quote's order), and the machine's operation is
 * the same for both or blank: they are told apart by the pieces.
 */
export const operationTexts = (
  sheet: Pick<JobSheet, "operations" | "partition">,
): ReadonlyMap<number, string> => {
  const pieces = sheet.partition?.pieces ?? [];
  return new Map(
    sheet.operations.map((op) => {
      const does = op.operationDescription || op.operationCode || "";
      const same = sheet.operations.filter(
        (o) => o.outsideProcess === null && o.machineCode === op.machineCode,
      );
      const piece =
        pieces.length === 2 && same.length === 2 && op.outsideProcess === null
          ? pieces[same.indexOf(op)]?.label
          : undefined;
      return [op.seq, [does, piece].filter(Boolean).join(" · ") || "—"];
    }),
  );
};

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
