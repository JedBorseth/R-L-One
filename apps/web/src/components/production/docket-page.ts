import {
  boardMsf,
  combinationText,
  type DocketType,
  inchesText,
  type JobSheet,
  partitionCutText,
  partitionDocket,
  sheetFt2Of,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import type { BoardLiner } from "@rl-one/domain/quoting";
import { dieSheetFacts, dieText } from "@/components/production/die-on-sheet";
import {
  boardLiner,
  glueTabOnLength,
  isSolidBoard,
  NOT_KNOWN_SHEETS_TEXT,
  orderNote,
  ourOrderText,
  printBandNote,
  restBoardText,
  sheetFluteMismatch,
  toIssueOf,
  twoPieceBand,
} from "@/components/production/docket-facts";
import { sampleText } from "@/components/production/job-sample";
import type { LaminatedInner } from "@/components/production/laminate-inner";
import { sheetChecks } from "@/components/production/sheet-gaps";
import { handHolesFact, printMethodText, type SpecFact } from "@/components/production/spec-facts";
import { packingText } from "@/components/specs/spec-detail";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { inchText, scoresInches, scoresMm, sizeInches, sizeMm } from "@/lib/units";

/** What a docket says, for job-sheet-document.tsx and pdf/job-sheet-pdf.tsx to lay out. */

type Board = NonNullable<JobSheet["board"]>;

const msfText = (msf: number) => `${formatNumber(msf)} MSF`;

export const pageTitle = (sheet: JobSheet, title: string) =>
  `${sheet.rush ? "Rush · " : ""}${title}${sheet.sample ? ` · ${sampleText(sheet.sample)}` : ""}`;

export const pageSubtitle = (sheet: JobSheet, page = "") =>
  [page, sheet.jobSheetPrintedAt ? "Reprint" : sheet.jobSheetVoidNote ? "Replaces a void copy" : ""]
    .filter(Boolean)
    .join(" · ");

export interface JobFact {
  readonly label: string;
  readonly value: string;
  readonly large?: boolean;
  readonly mono?: boolean;
}

export const jobFacts = (sheet: JobSheet): ReadonlyArray<JobFact> => [
  { label: "Job no.", value: String(sheet.woNo), large: true, mono: true },
  { label: "Quantity", value: formatInteger(sheet.quantity), large: true },
  { label: "Due", value: formatDate(sheet.dueOn), large: true },
  {
    label: "Item",
    value: (sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : "") || sheet.partNo,
    mono: true,
  },
  { label: "Our order", value: ourOrderText(sheet), mono: true },
  { label: "Customer ref", value: sheet.customerRef || "—" },
];

export interface DocketBand {
  readonly label: string;
  readonly note?: string;
  readonly facts: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly missing?: boolean;
  }>;
}

const known = (label: string, value: string | null, missing: string) =>
  value === null ? { label, value: missing, missing: true } : { label, value };

/** A band per tool the job needs. */
export const toolingBands = (sheet: JobSheet): ReadonlyArray<DocketBand> => [
  ...(sheet.dieCut
    ? [
        {
          label: "Die cut",
          facts: [
            known("Die", dieText(sheet) || null, "Die ref not on the item"),
            known("Kept at", sheet.dieLocation, "Location not recorded"),
            ...dieSheetFacts(sheet).map((f) => known(f.label, f.value, f.missing ?? "")),
          ],
        },
      ]
    : []),
  ...(sheet.printed
    ? [
        {
          label: "Printed",
          note: printBandNote(sheet),
          facts: [
            known("Plate", sheet.printRef || null, "Plate ref not on the item"),
            known("Kept at", sheet.plateLocation, "Location not recorded"),
            {
              label: printMethodText(sheet),
              value: sheet.colours.join(", ") || "Colours not on the item",
            },
          ],
        },
      ]
    : []),
];

const partitionBand = (
  p: NonNullable<JobSheet["partition"]>,
  { quantity, board }: JobSheet,
): DocketBand => {
  const { sheets, working } = partitionDocket(p, quantity, board);
  const inches = (w: number, l: number) => `${inchesText(w)} × ${inchesText(l)}″`;
  return {
    label: "Partition",
    note: [`${p.cells} · ${partitionCutText(p)}`, ...working].map((text) => `${text}.`).join(" "),
    facts: [
      ...p.pieces.map((x) => ({
        label: `${x.label} (H × L)`,
        value: `${x.perUnit} × ${inches(x.heightIn, x.lengthIn)} · ${formatInteger(quantity * x.perUnit)}`,
      })),
      ...sheets.map((s) => ({
        label: `${s.label} (W × L)`,
        value: `${inches(s.widthIn, s.lengthIn)} · ${s.up} up · ${formatInteger(s.sheets)} sheets${
          s.dieWidthIn !== null && s.dieLengthIn !== null
            ? ` · die ${inches(s.dieWidthIn, s.dieLengthIn)}`
            : ""
        }`,
      })),
    ],
  };
};

/** No "glued to" line: the floor found it confusing. */
export const laminatedBand = (side: "outer" | "inner", { board }: LaminatedInner): DocketBand => ({
  label: "Laminated",
  note: "The sleeve is drawn mirrored, as it lies on the back of the outer: glue tab over glue tab, scores lined up, so the laminated blank still folds as a box.",
  facts:
    side === "outer"
      ? [{ label: "Inner", value: "Sleeve · page 2" }]
      : [
          { label: "This page", value: "Inner sleeve" },
          {
            label: "Board",
            value: !board
              ? "Not on the item"
              : board.source === "stock"
                ? `Stock sheet ${board.partNo ?? ""}`.trim()
                : "Sheets ordered for the job",
          },
        ],
});

export const checkBand = (sheet: JobSheet): DocketBand | null => {
  const note = sheetChecks(sheet).join(" ");
  return note === "" ? null : { label: "Check first", note, facts: [] };
};

/** The bands after the tooling's. */
export const madeOfBands = (
  sheet: JobSheet,
  docket: DocketType,
  inner: LaminatedInner | null,
  /** How a name from the item is written: the PDF puts a × between its sizes. */
  written = (name: string) => name,
): ReadonlyArray<DocketBand> => {
  const { quantity, piecesPerBox, partition, secondComponent: second, kitOf } = sheet;
  const bands: Array<DocketBand> = [];
  if (partition) bands.push(partitionBand(partition, sheet));
  if (!partition && piecesPerBox > 1) {
    const { label, note, each, toMake, units } = twoPieceBand(sheet, docket);
    bands.push({
      label,
      note,
      facts: [
        { label: each, value: String(piecesPerBox) },
        { label: toMake, value: formatInteger(quantity * piecesPerBox) },
        { label: units, value: formatInteger(quantity) },
      ],
    });
  }
  // A style of two components, the second with a blank of its own (OrderlineBOX `dimwidth2`).
  if (!partition && second) {
    bands.push({
      label: "Component 2",
      note: `Each box also takes ${second.piecesPerBox} of this blank, cut from its own sheets.`,
      facts: [
        {
          label: "Blank (W × L)",
          value: sizeInches([second.blankWidth16ths, second.blankLength16ths]),
        },
        {
          label: "Number out (W × L)",
          value: `${second.numberOutDeckle} × ${second.numberOutChop}`,
        },
        {
          label: "Sheet (W × L)",
          value: sizeInches([second.sheetDeckle16ths, second.sheetChop16ths]),
        },
        { label: "Pieces to make", value: formatInteger(quantity * second.piecesPerBox) },
        { label: "Sheets", value: formatInteger(second.sheetsRequired) },
        { label: "MSF", value: msfText(second.msf) },
      ],
    });
  }
  if (inner) bands.push(laminatedBand("outer", inner));
  if (kitOf) {
    bands.push({
      label: "Kit part",
      note: `Goes into ${written(kitOf.description || kitOf.partNo)}.`,
      facts: [
        { label: "Kit job", value: String(kitOf.woNo) },
        { label: "Kit", value: kitOf.partNo },
        { label: "Kits", value: formatInteger(kitOf.quantity) },
        { label: "Kit due", value: formatDate(kitOf.dueOn) },
      ],
    });
  }
  return bands;
};

/** Something wrong on the item itself, boxed under the drawings so it is not missed. */
export const itemChecks = (sheet: JobSheet): ReadonlyArray<string> => {
  const flutes = sheetFluteMismatch(sheet);
  return [
    ...(flutes === null ? [] : [`Check the flute: ${flutes}`]),
    ...(glueTabOnLength(sheet)
      ? [
          "Check the item: its glue tab is on a length panel. RL Packaging puts the glue tab on the smaller width panel.",
        ]
      : []),
  ];
};

export const sleeveFacts = (
  sheet: JobSheet,
  { sleeve, ownSize }: LaminatedInner,
): ReadonlyArray<SpecFact> => {
  if (!sleeve) return [];
  const holes = handHolesFact(sheet);
  const blank = [sleeve.blankWidth16ths, sleeve.blankLength16ths];
  // Drawn mirrored, so its scores read in the order they are kept: glue tab first.
  const cross = sleeve.crossScores16ths;
  const glueTab = cross[0] ?? 0;
  return [
    ...(holes ? [{ ...holes, label: `${holes.label}, as the outer's` }] : []),
    { key: "blank", label: "Blank (H × L)", value: sizeInches(blank), detail: sizeMm(blank) },
    {
      key: "cross",
      label: "Cross scores (glue tab, panels)",
      value: scoresInches(cross),
      detail: scoresMm(cross),
      wide: true,
    },
    { key: "glue", label: "Glue tab", value: glueTab > 0 ? `${inchText(glueTab)}″` : "None" },
    {
      key: "mirrored",
      label: ownSize ? "Its own size, mirrored" : "Same as the outer, mirrored",
      value: ownSize
        ? "Not the outer's blank: cut to this size, glue tab on the left"
        : "Blank length and every cross score, glue tab on the left",
      wide: true,
    },
    {
      key: "flaps",
      label: "No flaps",
      value: ownSize ? "Body only" : "Body only, as tall as the outer's depth",
      wide: true,
    },
  ];
};

export const jobNotes = (sheet: JobSheet) =>
  [
    sheet.sample
      ? `${sampleText(sheet.sample)}: for the customer's approval, not for stock. ${sheet.sampleNotes.trim()}`.trim()
      : "",
    sheet.specialRequirements.trim(),
    sheet.jobNotes.trim(),
    orderNote(sheet),
    sheet.documents.length > 0
      ? `See documents: ${sheet.documents
          .map((d) => (d.notes.trim() ? `${d.reference} (${d.notes.trim()})` : d.reference))
          .join("; ")}`
      : "",
  ].filter(Boolean);

const linerText: Record<BoardLiner, string> = {
  kraft: "Kraft",
  white: "White",
  coated: "Coated white",
};

/** Kraft or white beside the product's name, so nobody runs the wrong board. */
export const linerTagText = (board: JobSheet["board"]) => {
  const liner = boardLiner(board);
  if (liner === null || board === null) return "Kraft or white not on the item";
  return isSolidBoard(board) ? board.grade : linerText[liner];
};

export interface DocketRow {
  readonly label: string;
  readonly value: string;
  readonly aside?: string;
  readonly capitals?: boolean;
}

/** The board's box, for the `job` itself or, without it, for its inner sleeve. */
export const boardRows = (board: Board, job?: JobSheet): ReadonlyArray<DocketRow> => {
  const { orderSheet, source } = board;
  const second = job?.secondComponent ?? null;
  const overage = job?.boardOveragePct ?? 0;
  // A partition with no pieces on file: its sheets can't be worked out, though ones someone
  // chose for the job (a board decision) are known.
  const noPieces = job?.gaps.includes("pieces") ?? false;
  const notKnown = noPieces && board.sheetsRequired === 0;
  const rows: Array<DocketRow> = [
    {
      label: "Grade",
      value: `${board.grade}${board.fluteCode ? ` · ${board.fluteCode} flute` : ""}`,
    },
  ];
  if (board.boardCombination) {
    rows.push({ label: "Combination", value: combinationText(board.boardCombination) });
  }
  if (!isSolidBoard(board)) {
    rows.push({ label: "Liner", value: linerText[boardLiner(board) ?? "kraft"], capitals: true });
  }
  rows.push(
    source === "stock"
      ? { label: "Stock sheet", value: board.partNo ?? "—" }
      : { label: "From", value: board.supplierName ?? board.supplierCode ?? "—" },
    {
      label: orderSheet ? "Press sheet (W × L)" : "Sheet (W × L)",
      value:
        board.sheetDeckle16ths > 0
          ? sizeInches([board.sheetDeckle16ths, board.sheetChop16ths])
          : "—",
    },
    {
      label: orderSheet ? "Press sheets" : "Sheets needed",
      value: notKnown ? NOT_KNOWN_SHEETS_TEXT : formatInteger(board.sheetsRequired),
      aside: board.numberUp > 1 && !noPieces ? ` (${board.numberUp} out)` : "",
    },
  );
  if (board.rest) rows.push({ label: "And its own board", value: restBoardText(board.rest) });
  if (orderSheet) {
    rows.push(
      {
        label: "Order sheet (W × L)",
        value: sizeInches([orderSheet.sheetDeckle16ths, orderSheet.sheetChop16ths]),
        aside: ` (${orderSheet.across} × ${orderSheet.along} press sheets)`,
      },
      {
        label: "Order sheets",
        value: formatInteger(orderSheet.sheets),
        aside: ", cut down first",
      },
    );
  }
  if (!notKnown) rows.push({ label: "MSF", value: msfText(board.msf) });
  if (second) rows.push({ label: "MSF with comp. 2", value: msfText(board.msf + second.msf) });
  if (source === "stock" && overage > 0 && !notKnown) {
    const issue = toIssueOf(board, second, overage);
    rows.push({
      label: "To issue",
      value: formatInteger(issue.sheets),
      aside: ` (${issue.how})`,
    });
  }
  if (job && job.issuedQty !== 0) {
    rows.push({ label: "Issued", value: formatInteger(job.issuedQty) });
  }
  return rows;
};

export const boardOrderText = (o: JobSheet["boardOrders"][number]) =>
  ` · ${formatInteger(o.quantity)}${
    o.sheetDeckle16ths !== null && o.sheetChop16ths !== null && o.sheetDeckle16ths > 0
      ? ` (${msfText(boardMsf(o.quantity, sheetFt2Of(o.sheetDeckle16ths, o.sheetChop16ths)))})`
      : ""
  } due ${formatDate(o.dueOn)}${o.receivedQty > 0 ? ` · ${formatInteger(o.receivedQty)} in` : ""}`;

export const packingRows = (sheet: JobSheet): ReadonlyArray<DocketRow> => {
  const { palletQty, bundleQty } = sheet;
  const packing = packingText({ ...sheet.packing, palletQtyFixed: false });
  const fixed = sheet.packing.palletQtyFixed ? " (fixed)" : "";
  return [
    {
      label: "Pallet",
      value: sheet.palletTypeDescription || sheet.palletTypeCode || "—",
      aside:
        palletQty > 0
          ? ` · ${Math.ceil(sheet.quantity / palletQty)} of ${formatInteger(palletQty)}${fixed}`
          : "",
    },
    ...(packing === "" ? [] : [{ label: "Packing", value: packing }]),
    ...(sheet.bundled
      ? [
          {
            label: "Bundles",
            value: bundleQty > 0 ? `${formatInteger(bundleQty)} each` : "Bundled",
          },
        ]
      : []),
  ];
};

export const LAMINATOR_TEXT =
  "Laminate onto the back of the outer (page 1), glue tab over its glue tab and scores lined up with its cross scores.";

export const footerText = (sheet: JobSheet) =>
  [
    `Job ${sheet.woNo}`,
    `raised ${formatDate(sheet.createdAt)}`,
    ...(sheet.jobSheetPrintedAt ? [`first printed ${formatDate(sheet.jobSheetPrintedAt)}`] : []),
    ...(sheet.jobSheetVoidNote ? [`Replaces the earlier copy. ${sheet.jobSheetVoidNote}`] : []),
  ].join(" · ");

/** A tiny chart in the footer, for reading a tape measure against the docket's decimal inches. */
export const SIXTEENTHS = Array.from({ length: 15 }, (_, i) => {
  let num = i + 1;
  let den = 16;
  while (num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  return { fraction: `${num}/${den}`, decimal: String((i + 1) / 16).replace(/^0/, "") };
});
