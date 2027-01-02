import type { ToolingKind } from "@rl-one/domain";

/** What staff call a kind of tool. */
export const kindName = (kind: ToolingKind) => (kind === "die" ? "die" : "printing plate");
