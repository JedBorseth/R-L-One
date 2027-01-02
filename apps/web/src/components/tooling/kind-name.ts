import type { ToolingKind, ToolingNeed } from "@rl-one/domain";

/** What staff call a kind of tool. */
export const kindName = (kind: ToolingKind) => (kind === "die" ? "die" : "printing plate");

/** "Die ZZ-101" or "Plate ZZ-P1", as its own windows are headed. */
export const toolTitle = (tool: { readonly kind: ToolingKind; readonly number: string }) =>
  `${tool.kind === "die" ? "Die" : "Plate"} ${tool.number}`;

/** What a proposal is for: "New print plates (Black, Red)". */
export const whatOf = (need: ToolingNeed) =>
  need.kind === "die"
    ? "New cutting die"
    : `New print plates${need.colours.length > 0 ? ` (${need.colours.join(", ")})` : ""}`;

/** The same with a new die's number when its quote or item gives one. */
export const whatWithNumber = (need: ToolingNeed) =>
  [whatOf(need), need.dieNumber].filter(Boolean).join(" ");
