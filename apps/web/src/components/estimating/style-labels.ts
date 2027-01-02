import type {
  RouteCondition,
  RouteJoinCondition,
  StyleBlankLayout,
  StyleDimsMode,
  StyleRouteOp,
} from "@rl-one/domain";

/** How a style's sizes are worked out (OrderlineBOX's three dimensions modes). */
export const DIMS_MODES: ReadonlyArray<{ value: StyleDimsMode; label: string }> = [
  { value: "calculated", label: "Calculated blank and scores" },
  { value: "manual_scores", label: "Calculated blank, manual scores" },
  { value: "manual", label: "Manual blank and scores" },
];

export const blankLayoutLabel = (layout: StyleBlankLayout | null) =>
  BLANK_LAYOUTS.find((l) => l.value === layout)?.label ?? "Keyed by hand";

/** The conditions of a style step in words, "" when it is always copied. */
export const conditionsText = (op: StyleRouteOp): string => {
  const parts: Array<string> = [];
  if (op.joinCondition !== "any")
    parts.push(JOINS.find((j) => j.value === op.joinCondition)!.label);
  if (op.printColours !== null)
    parts.push(op.printColours === 0 ? "Plain" : `${op.printColours} colour`);
  if (op.handHoles) parts.push("Hand holes");
  if (op.componentNo !== null) parts.push(`Component ${op.componentNo}`);
  const yn = (label: string, c: RouteCondition) => {
    if (c !== "any") parts.push(`${label} ${c}`);
  };
  yn("Stock board", op.stockBoard);
  yn("Die cut", op.dieCut);
  yn("Case maker", op.caseMaker);
  return parts.join(" · ");
};

/** The FEFCO families the quoting engine lays out (docs/departures.md). */
export const BLANK_LAYOUTS: ReadonlyArray<{ value: StyleBlankLayout; label: string }> = [
  { value: "rsc", label: "0201 Regular slotted (RSC)" },
  { value: "hsc", label: "0200 Half slotted (HSC)" },
  { value: "fol", label: "0203 Full overlap (FOL)" },
  { value: "sleeve", label: "Sleeve (no flaps)" },
  { value: "tray", label: "Tray" },
  { value: "wrap", label: "5-panel wrap" },
  { value: "pad", label: "Pad" },
  { value: "die_cut", label: "Die cut (blank from the CAD)" },
];

export const JOINS: ReadonlyArray<{ value: RouteJoinCondition; label: string }> = [
  { value: "any", label: "Any" },
  { value: "glued", label: "Glued job" },
  { value: "stitched", label: "Stitched job" },
  { value: "joined", label: "Joined job" },
  { value: "unjoined", label: "Unjoined job" },
];
