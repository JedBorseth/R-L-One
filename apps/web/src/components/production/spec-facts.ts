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
  /** Two columns wide, for a long run of scores. */
  readonly wide?: boolean;
}

export const printMethodText = (sheet: JobSheet) =>
  sheet.printMethod
    ? (printLabel[sheet.printMethod as keyof typeof printLabel] ?? sheet.printMethod)
    : "Printed";

/**
 * The numbers the machines are set to, for the printed job sheet and the shop-floor tablet;
 * which ones depends on the docket. The job sheet prints the die and plate in bands of their
 * own (`tooling: false`), which a labour docket has no room for; the tablet lists them here.
 *
 * Whatever the docket, what the item says is done to the product is listed (`doneFacts`): a layout
 * that leaves one out sends the job out without it.
 */
export const specFacts = (
  sheet: JobSheet,
  docket: DocketType = sheet.docketType,
  options: {
    /** List the die and print. */
    readonly tooling?: boolean;
    /** A laminated job whose spec has its inner sleeve. */
    readonly hasInner?: boolean;
  } = {},
): ReadonlyArray<SpecFact> => {
  const { tooling = true, hasInner = false } = options;
  const shape = productShape(sheet, docket);
  const labour = docket === "labour";
  // A partition with no piece list: its size and blank as the item has them, and nothing worked
  // out from them, since they may be the old system's stand-ins.
  if (sheet.gaps.includes("pieces")) {
    const size = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
    const onItem = [sheet.blankWidth16ths, sheet.blankLength16ths];
    return [
      {
        key: "size",
        label: "Size on the item (L × W × H)",
        value: size.some((d) => d > 0) ? sizeInches(size) : "None",
        detail: size.some((d) => d > 0) ? sizeMm(size) : undefined,
      },
      { key: "cells", label: "Cells and slots", value: "Not on file" },
      {
        key: "pieces",
        label: "Pieces and sheets",
        value: "Not on file: the office adds them on the item's page",
        detail: onItem.every((d) => d > 0)
          ? `The ${sizeInches(onItem)} blank on the item is not a whole partition`
          : undefined,
        wide: true,
      },
      ...doneFacts(sheet, tooling || labour),
    ];
  }
  const pieces = shape === "partition" ? partitionPieces(sheet) : null;
  if (pieces) {
    const inside = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
    return [
      {
        key: "size",
        label: "Inside size (L × W × H)",
        value: sizeInches(inside),
        detail: insideMm(sheet, pieces),
      },
      {
        key: "cells",
        label: "Cells",
        value: `${pieces.cellsAlong} × ${pieces.cellsAcross} = ${pieces.cellsAlong * pieces.cellsAcross}`,
      },
      ...pieceFacts(pieces.long, pieces.cellsAlong),
      ...pieceFacts(pieces.short, pieces.cellsAcross),
      ...doneFacts(sheet, tooling || labour),
    ];
  }
  // A pad or strip with no product size on the spec is its blank, as its drawing shows.
  const dims =
    shape === "flat" || shape === "partition"
      ? [sheet.length16ths || sheet.blankLength16ths, sheet.width16ths || sheet.blankWidth16ths]
      : [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const blank = [sheet.blankWidth16ths, sheet.blankLength16ths];
  const blankKnown = blank.every((d) => d > 0);
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
  const split = sheetSplit(sheet);
  const slotted = shape === "box" && !sheet.dieCut ? slottedGeometry(sheet) : null;
  // A stock sheet chosen for the job can take more than the item's own number out, as when the
  // blanks are turned on it. What the sheets needed are counted from is what gets cut.
  const sheetUp = sheet.board?.numberUp ?? numberUp;
  const facts: Array<SpecFact> = [];
  // A kit's size is its parts'.
  if (!isKit(sheet) || dims.some((d) => d > 0)) {
    facts.push({
      key: "size",
      label:
        shape === "partition"
          ? "Strip (L × H)"
          : shape === "flat"
            ? "Size (L × W)"
            : "Inside size (L × W × D)",
      value: sizeInches(dims),
      detail: sizeMm(dims),
    });
  }
  if (shape !== "flat" && shape !== "partition" && !labour) {
    facts.push({
      key: "blank",
      label: "Blank (W × L)",
      value: blankKnown ? sizeInches(blank) : NO_BLANK_TEXT,
      detail: blankKnown ? sizeMm(blank) : undefined,
    });
  }
  if (shape === "partition") {
    facts.push({
      key: "slots",
      label: "Slot spacing",
      value: scoresInches(sheet.millScores16ths) || "None",
      detail: scoresMm(sheet.millScores16ths),
    });
  } else if (!labour) {
    // A slotted blank is drawn turned half a turn (glue flap on the right): list its scores
    // in the order they are drawn, left to right and top to bottom.
    const asDrawn = shape === "box" && !sheet.dieCut;
    const mill = asDrawn ? [...sheet.millScores16ths].reverse() : sheet.millScores16ths;
    const cross = asDrawn ? [...sheet.crossScores16ths].reverse() : sheet.crossScores16ths;
    if (mill.length > 0) {
      facts.push({
        key: "mill",
        label: shape === "box" ? millScoresLabel(slotted, asDrawn) : "Scores",
        value: scoresInches(mill),
        detail: scoresMm(mill),
      });
    }
    if (cross.length > 0) {
      facts.push({
        key: "cross",
        label: asDrawn
          ? "Cross scores as drawn (panels, glue flap)"
          : shape === "box"
            ? "Cross scores (glue flap, panels)"
            : "Cross scores",
        value: scoresInches(cross),
        detail: scoresMm(cross),
        wide: cross.length > 3,
      });
    }
  }
  if ((shape === "box" || shape === "tray") && !labour && sheet.closure !== "none") {
    const joint =
      sheet.joint === "none" ? "" : (jointLabel[sheet.joint as SpecJoint] ?? sheet.joint);
    facts.push({
      key: "closure",
      label: "Closure",
      value: closureLabel[sheet.closure as SpecClosure] ?? sheet.closure,
      detail: [
        joint && `${joint} joint`,
        sheet.glueFlap16ths > 0 && `${inchText(sheet.glueFlap16ths)}″ glue flap`,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (Math.max(numberUp, sheetUp) > 1 && !labour) {
    // Across and down only when they are known to fit the sheet: an item from the old system
    // often has "1 × 30" for 30 on a sheet however they lie.
    facts.push(
      split
        ? {
            key: "up",
            label: "Number out (W × L)",
            value: `${split.across} × ${split.down} = ${split.across * split.down}`,
          }
        : {
            key: "up",
            label: "Number out",
            value: `${sheetUp} from ${sheet.board?.source === "stock" ? "the stock sheet" : "a sheet"}`,
          },
    );
  }
  if (docket === "laminated" && !hasInner && !isKit(sheet) && !sheet.kitOf) {
    facts.push({ key: "inner", label: "Inner", value: "Not on the item" });
  }
  return [...facts, ...doneFacts(sheet, tooling || labour)];
};

/** Hand holes on any docket, as its facts grid says them; null for none. */
export const handHolesFact = (sheet: Pick<JobSheet, "handHoles">): SpecFact | null =>
  sheet.handHoles === "none"
    ? null
    : { key: "handholes", label: "Hand holes", value: handHolesLabel[sheet.handHoles] };

/** What is done to the product on every docket: hand holes, and the die and print with `tooling`. */
const doneFacts = (sheet: JobSheet, tooling: boolean): ReadonlyArray<SpecFact> => {
  const holes = handHolesFact(sheet);
  return [
    ...(holes ? [holes] : []),
    ...(tooling && sheet.dieCut
      ? [{ key: "die", label: "Die", value: sheet.dieRef || "Die ref not on the item" }]
      : []),
    ...(tooling && sheet.printed
      ? [
          {
            key: "print",
            label: `Print${sheet.printRef ? ` · plate ${sheet.printRef}` : ""}`,
            value: printMethodText(sheet),
            detail: sheet.colours.join(", ") || undefined,
          },
        ]
      : []),
  ];
};

/**
 * What the mill scores are, in the order they are drawn: a half-slotted box has one flap. "As
 * drawn" says why they can read the other way round from the board PO and the item.
 */
const millScoresLabel = (g: ReturnType<typeof slottedGeometry>, asDrawn: boolean) => {
  const scores = asDrawn ? "Mill scores as drawn" : "Mill scores";
  if (!g) return scores;
  if (flapsOf(g).length === 1) {
    return g.bodyFrom === 0 ? `${scores} (flap–depth)` : `${scores} (depth–flap)`;
  }
  return g.mill.length === 3 ? `${scores} (flap–depth–flap)` : `${scores} (flap, body, flap)`;
};

/** A partition's inside size in millimetres, each side as its piece has it. */
const insideMm = (sheet: JobSheet, { long, short }: PartitionPieces) => {
  const side = (size: number, piece16ths: number, mm: number) =>
    size === piece16ths ? mm : toMm(size);
  return `${[
    side(sheet.length16ths, long.length16ths, long.lengthMm),
    side(sheet.width16ths, short.length16ths, short.lengthMm),
    side(sheet.depth16ths, long.height16ths, long.heightMm),
  ].join(" × ")} mm`;
};

/** A partition piece's count and size, and how far apart its slots are. */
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
