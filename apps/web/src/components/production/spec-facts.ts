import type { DocketType, JobSheet, SpecClosure, SpecJoint } from "@rl-one/domain";
import { productShape } from "@/components/production/docket-drawings";
import { closureLabel, jointLabel, printLabel } from "@/components/specs/spec-detail";
import { inchText, scoresInches, scoresMm, sizeInches, sizeMm } from "@/lib/units";

export interface SpecFact {
  readonly key: string;
  readonly label: string;
  /** Sizes are in inches here, with the millimetres in `detail`. Empty when unknown. */
  readonly value: string;
  readonly detail?: string | undefined;
}

/**
 * The numbers the machines are set to, for the printed job sheet and the shop-floor tablet;
 * which ones depends on the docket.
 */
export const specFacts = (
  sheet: JobSheet,
  docket: DocketType = sheet.docketType,
): ReadonlyArray<SpecFact> => {
  const shape = productShape(sheet, docket);
  const labour = docket === "labour";
  // A pad or strip with no product size on the spec is its blank, as its drawing shows.
  const dims =
    shape === "flat" || shape === "partition"
      ? [sheet.length16ths || sheet.blankLength16ths, sheet.width16ths || sheet.blankWidth16ths]
      : [sheet.length16ths, sheet.width16ths, sheet.depth16ths];
  const blank = [sheet.blankWidth16ths, sheet.blankLength16ths];
  const numberUp = sheet.numberOutDeckle * sheet.numberOutChop;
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
    if (sheet.millScores16ths.length > 0) {
      facts.push({
        key: "mill",
        label: shape === "box" ? "Mill scores (flap–depth–flap)" : "Scores",
        value: scoresInches(sheet.millScores16ths),
        detail: scoresMm(sheet.millScores16ths),
      });
    }
    if (sheet.crossScores16ths.length > 0) {
      facts.push({
        key: "cross",
        label: shape === "box" ? "Cross scores (glue flap, panels)" : "Cross scores",
        value: scoresInches(sheet.crossScores16ths),
        detail: scoresMm(sheet.crossScores16ths),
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
  if (sheet.dieCut) {
    facts.push({ key: "die", label: "Die", value: sheet.dieRef || "Die ref not on the item" });
  }
  if (numberUp > 1 && !labour) {
    facts.push({
      key: "up",
      label: "Number out",
      value: `${sheet.numberOutDeckle} × ${sheet.numberOutChop} = ${numberUp}`,
    });
  }
  if (docket === "laminated") {
    facts.push({ key: "face", label: "Face sheet", value: "See notes" });
  }
  if (sheet.printed) {
    facts.push({
      key: "print",
      label: `Print${sheet.printRef ? ` · plate ${sheet.printRef}` : ""}`,
      value: sheet.printMethod
        ? (printLabel[sheet.printMethod as keyof typeof printLabel] ?? sheet.printMethod)
        : "Printed",
      detail: sheet.colours.join(", ") || undefined,
    });
  }
  return facts;
};
