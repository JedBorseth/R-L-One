import { toolingConditions } from "@rl-one/domain/literals";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";

export const toolingSearch = searchParams({
  q: string,
  condition: literal(toolingConditions),
  retired: boolean,
  repair: boolean,
  /** A size to find, as typed: "12 x 8" or "12 x 8 x 4". */
  size: string,
  /** Only tools not used in this many months and not needed now. */
  unused: number,
});

export type ToolingSearch = ReturnType<typeof toolingSearch>;
