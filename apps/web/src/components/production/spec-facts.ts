import type { DocketType, JobSheet, SpecClosure, SpecJoint } from "@rl-one/domain";
import { productShape } from "@/components/production/docket-facts";
import { type PartitionPiece, partitionPieces } from "@/components/production/partition-pieces";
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
 * own (`tooling: false`); the tablet lists them here.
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
  const pieces = shape === "partition" ? partitionPieces(sheet) : null;
  if (pieces) {
    const inside = [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
    return [
      {
        key: "size",
        label: "Inside size (L × W × H)",
        value: sizeInches(inside),
        detail: sizeMm(inside),
      },
      {
        key: "cells",
        label: "Cells",
        value: `${pieces.cellsAlong} × ${pieces.cellsAcross} = ${pieces.cellsAlong * pieces.cellsAcross}`,
      },
      ...pieceFacts(pieces.long, pieces.cellsAlong),
      ...pieceFacts(pieces.short, pieces.cellsAcross),
    ];
  }
  // A pad or strip with no product size on the spec is its blank, as its drawing shows.
  const dims =
    shape === "flat" || shape === "partition"
      ? [sheet.length16ths || sheet.blankLength16ths, sheet.width16ths || sheet.blankWidth16ths]
      : [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const blank = [sheet.blankWidth16ths, sheet.blankLength16ths];
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
  // A stock sheet chosen for the job can take more than the item's own number out, as when the
  // blanks are turned on it. What the sheets needed are counted from is what gets cut.
  const sheetUp = sheet.board?.numberUp ?? numberUp;
  const facts: Array<SpecFact> = [
    {
      key: "size",
      label:
        shape === "partition"
          ? "Strip (L × H)"
          : shape === "flat"
            ? "Size (L × W)"
            : "Inside size (L × W × D)",
      value: sizeInches(dims),
      detail: sizeMm(dims),
    },
  ];
  if (shape !== "flat" && shape !== "partition" && !labour) {
    facts.push({
      key: "blank",
      label: "Blank (W × L)",
      value: sizeInches(blank),
      detail: sizeMm(blank),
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
        label: shape === "box" ? "Mill scores (flap–depth–flap)" : "Scores",
        value: scoresInches(mill),
        detail: scoresMm(mill),
      });
    }
    if (cross.length > 0) {
      facts.push({
        key: "cross",
        label: asDrawn
          ? "Cross scores (panels, glue flap)"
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
  if (sheet.handHoles !== "none" && !labour) {
    facts.push({ key: "handholes", label: "Hand holes", value: handHolesLabel[sheet.handHoles] });
  }
  if (tooling && sheet.dieCut) {
    facts.push({ key: "die", label: "Die", value: sheet.dieRef || "Die ref not on the item" });
  }
  if (Math.max(numberUp, sheetUp) > 1 && !labour) {
    facts.push(
      sheetUp === numberUp
        ? {
            key: "up",
            label: "Number out (W × L)",
            value: `${sheet.numberOutDeckle} × ${sheet.numberOutChop} = ${numberUp}`,
          }
        : { key: "up", label: "Number out", value: `${sheetUp} from the stock sheet` },
    );
  }
  if (docket === "laminated" && !hasInner) {
    facts.push({ key: "inner", label: "Inner", value: "Not on the item" });
  }
  if (sheet.printed && (tooling || labour)) {
    facts.push({
      key: "print",
      label: `Print${tooling && sheet.printRef ? ` · plate ${sheet.printRef}` : ""}`,
      value: printMethodText(sheet),
      detail: (tooling && sheet.colours.join(", ")) || undefined,
    });
  }
  return facts;
};

/** A partition piece's count and size, and how far apart its slots are. */
const pieceFacts = (piece: PartitionPiece, cells: number): ReadonlyArray<SpecFact> => {
  const size = [piece.length16ths, piece.height16ths];
  const every = piece.length16ths / cells;
  const name = piece.kind === "long" ? "Long pieces" : "Short pieces";
  return [
    {
      key: `${piece.kind}-size`,
      label: `${name} (L × H)`,
      value: `${piece.count} × ${sizeInches(size)}`,
      detail: sizeMm(size),
    },
    {
      key: `${piece.kind}-slots`,
      label: `${name}: slots from the ${piece.slotFrom}`,
      value: `${cells - 1} slots, every ${inchText(every)}″`,
      detail: `${toMm(every)} mm apart, cut halfway`,
    },
  ];
};
