import {
  type DocketType,
  type JobSheet,
  NO_BLANK_TEXT,
  type SpecClosure,
  type SpecJoint,
} from "@rl-one/domain";
import { isKit, productShape } from "@/components/production/docket-facts";
import {
  type PartitionPiece,
  type PartitionPieces,
  partitionPieces,
  spaceMm,
} from "@/components/production/partition-pieces";
import { flapsOf, sheetSplit, slottedGeometry } from "@/components/production/slotted-geometry";
import {
  closureLabel,
  handHolesLabel,
  jointLabel,
  printLabel,
} from "@/components/specs/spec-detail";
import { inchText, scoresInches, scoresMm, sizeInches, sizeMm, toMm } from "@/lib/units";

export interface SpecFact {
  readonly key: string;
  readonly label: string;
  /** Sizes are in inches here, with the millimetres in `detail`. Empty when unknown. */
  readonly value: string;
  readonly detail?: string | undefined;
  readonly wide?: boolean;
}

export const printMethodText = (sheet: JobSheet) =>
  sheet.printMethod
    ? (printLabel[sheet.printMethod as keyof typeof printLabel] ?? sheet.printMethod)
    : "Printed";

/**
 * The numbers the machines are set to, for the printed job sheet and the shop-floor tablet. The job
 * sheet prints the die and plate in bands of their own (`tooling: false`), which a labour docket
 * has no room for. Every docket lists what is done to the product: one that left it out would
 * send the job out without it.
 */
export const specFacts = (
  sheet: JobSheet,
  docket: DocketType = sheet.docketType,
  options: {
    readonly tooling?: boolean;
    /** A laminated job whose spec has its inner sleeve. */
    readonly hasInner?: boolean;
  } = {},
): ReadonlyArray<SpecFact> => {
  const { tooling = true, hasInner = false } = options;
  const shape = productShape(sheet, docket);
  const labour = docket === "labour";
  const size = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const blank = [sheet.blankWidth16ths, sheet.blankLength16ths];
  const blankKnown = blank.every((d) => d > 0);
  const done = doneFacts(sheet, tooling || labour);
  // A partition with no piece list: nothing is worked out from its size and blank, which may be
  // the old system's stand-ins.
  if (sheet.gaps.includes("pieces")) {
    const sizeLabel = "Size on the item (L × W × H)";
    return [
      size.some((d) => d > 0)
        ? sized("size", sizeLabel, size)
        : { key: "size", label: sizeLabel, value: "None" },
      { key: "cells", label: "Cells and slots", value: "Not on file" },
      {
        key: "pieces",
        label: "Pieces and sheets",
        value: "Not on file: the office adds them on the item's page",
        detail: blankKnown
          ? `The ${sizeInches(blank)} blank on the item is not a whole partition`
          : undefined,
        wide: true,
      },
      ...done,
    ];
  }
  const pieces = shape === "partition" ? partitionPieces(sheet) : null;
  if (pieces) {
    const { cellsAlong, cellsAcross } = pieces;
    return [
      {
        key: "size",
        label: "Inside size (L × W × H)",
        value: sizeInches(size),
        detail: insideMm(sheet, pieces),
      },
      {
        key: "cells",
        label: "Cells",
        value: `${cellsAlong} × ${cellsAcross} = ${cellsAlong * cellsAcross}`,
      },
      ...pieceFacts(pieces.long, cellsAlong),
      ...pieceFacts(pieces.short, cellsAcross),
      ...done,
    ];
  }
  const boxy = shape === "box" || shape === "tray";
  // A pad or strip with no product size on the spec is its blank, as its drawing shows.
  const dims = boxy
    ? size
    : [sheet.length16ths || sheet.blankLength16ths, sheet.width16ths || sheet.blankWidth16ths];
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
  // A stock sheet chosen for the job can take more than the item's own number out.
  const sheetUp = sheet.board?.numberUp ?? numberUp;
  const split = sheetSplit(sheet);
  // A slotted blank is drawn turned half a turn (glue flap on the right): its scores are listed
  // as drawn, left to right and top to bottom.
  const asDrawn = shape === "box" && !sheet.dieCut;
  const inOrder = (scores: ReadonlyArray<number>) => (asDrawn ? [...scores].reverse() : scores);
  const mill = inOrder(sheet.millScores16ths);
  const cross = inOrder(sheet.crossScores16ths);
  const joint = sheet.joint === "none" ? "" : (jointLabel[sheet.joint as SpecJoint] ?? sheet.joint);
  return [
    // A kit's size is its parts'.
    (!isKit(sheet) || dims.some((d) => d > 0)) &&
      sized(
        "size",
        boxy ? "Inside size (L × W × D)" : shape === "flat" ? "Size (L × W)" : "Strip (L × H)",
        dims,
      ),
    boxy &&
      !labour &&
      (blankKnown
        ? sized("blank", "Blank (W × L)", blank)
        : { key: "blank", label: "Blank (W × L)", value: NO_BLANK_TEXT }),
    shape === "partition" && {
      key: "slots",
      label: "Slot spacing",
      value: scoresInches(mill) || "None",
      detail: scoresMm(mill),
    },
    shape !== "partition" &&
      !labour &&
      mill.length > 0 && {
        key: "mill",
        label:
          shape === "box"
            ? millScoresLabel(asDrawn ? slottedGeometry(sheet) : null, asDrawn)
            : "Scores",
        value: scoresInches(mill),
        detail: scoresMm(mill),
      },
    shape !== "partition" &&
      !labour &&
      cross.length > 0 && {
        key: "cross",
        label: asDrawn
          ? "Cross scores as drawn (panels, glue flap)"
          : shape === "box"
            ? "Cross scores (glue flap, panels)"
            : "Cross scores",
        value: scoresInches(cross),
        detail: scoresMm(cross),
        wide: cross.length > 3,
      },
    boxy &&
      !labour &&
      sheet.closure !== "none" && {
        key: "closure",
        label: "Closure",
        value: closureLabel[sheet.closure as SpecClosure] ?? sheet.closure,
        detail: [
          joint && `${joint} joint`,
          sheet.glueFlap16ths > 0 && `${inchText(sheet.glueFlap16ths)}″ glue flap`,
        ]
          .filter(Boolean)
          .join(" · "),
      },
    // Across and down only when they are known to fit the sheet: an item from the old system
    // often has "1 × 30" for 30 on a sheet however they lie.
    Math.max(numberUp, sheetUp) > 1 &&
      !labour && {
        key: "up",
        label: split ? "Number out (W × L)" : "Number out",
        value: split
          ? `${split.across} × ${split.down} = ${split.across * split.down}`
          : `${sheetUp} from ${sheet.board?.source === "stock" ? "the stock sheet" : "a sheet"}`,
      },
    docket === "laminated" &&
      !hasInner &&
      !isKit(sheet) &&
      !sheet.kitOf && { key: "inner", label: "Inner", value: "Not on the item" },
    ...done,
  ].filter(isFact);
};

const isFact = (fact: SpecFact | false | null): fact is SpecFact => !!fact;

const sized = (key: string, label: string, dims: ReadonlyArray<number>): SpecFact => ({
  key,
  label,
  value: sizeInches(dims),
  detail: sizeMm(dims),
});

export const handHolesFact = (sheet: Pick<JobSheet, "handHoles">): SpecFact | null =>
  sheet.handHoles === "none"
    ? null
    : { key: "handholes", label: "Hand holes", value: handHolesLabel[sheet.handHoles] };

/** What is done to the product on every docket. */
const doneFacts = (sheet: JobSheet, tooling: boolean): ReadonlyArray<SpecFact> =>
  [
    handHolesFact(sheet),
    tooling &&
      sheet.dieCut && {
        key: "die",
        label: "Die",
        value: sheet.dieRef || "Die ref not on the item",
      },
    tooling &&
      sheet.printed && {
        key: "print",
        label: `Print${sheet.printRef ? ` · plate ${sheet.printRef}` : ""}`,
        value: printMethodText(sheet),
        detail: sheet.colours.join(", "),
      },
  ].filter(isFact);

/** "As drawn" says why they can read the other way round from the board PO and the item. */
const millScoresLabel = (g: ReturnType<typeof slottedGeometry>, asDrawn: boolean) => {
  const scores = asDrawn ? "Mill scores as drawn" : "Mill scores";
  if (!g) return scores;
  if (flapsOf(g).length === 1) {
    return g.bodyFrom === 0 ? `${scores} (flap–depth)` : `${scores} (depth–flap)`;
  }
  return g.mill.length === 3 ? `${scores} (flap–depth–flap)` : `${scores} (flap, body, flap)`;
};

const insideMm = (sheet: JobSheet, { long, short }: PartitionPieces) => {
  const side = (size: number, piece16ths: number, mm: number) =>
    size === piece16ths ? mm : toMm(size);
  return `${[
    side(sheet.length16ths, long.length16ths, long.lengthMm),
    side(sheet.width16ths, short.length16ths, short.lengthMm),
    side(sheet.depth16ths, long.height16ths, long.heightMm),
  ].join(" × ")} mm`;
};

const pieceFacts = (piece: PartitionPiece, cells: number): ReadonlyArray<SpecFact> => {
  const every = piece.length16ths / cells;
  const name = piece.kind === "long" ? "Long pieces" : "Short pieces";
  return [
    {
      key: `${piece.kind}-size`,
      label: `${name} (L × H)`,
      value: `${piece.count} × ${sizeInches([piece.length16ths, piece.height16ths])}`,
      detail: `${piece.lengthMm} × ${piece.heightMm} mm`,
    },
    {
      key: `${piece.kind}-slots`,
      label: `${name}: slots from the ${piece.slotFrom}`,
      value: `${cells - 1} slots, every ${inchText(every)}″`,
      detail: `${spaceMm(piece)} mm apart, cut halfway`,
    },
  ];
};
