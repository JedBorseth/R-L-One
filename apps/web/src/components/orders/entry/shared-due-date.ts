import type { SalesOrderLine } from "@rl-one/domain";

/**
 * The due date to propose for a line added to a saved order: that of its open lines, when they
 * share one that hasn't passed. Null leaves it to the sales lead time.
 */
export const sharedDueDate = (
  lines: ReadonlyArray<Pick<SalesOrderLine, "status" | "dueOn">>,
  today: string,
): string | null => {
  const [due, ...others] = new Set(lines.filter((l) => l.status === "open").map((l) => l.dueOn));
  return due !== undefined && others.length === 0 && due >= today ? due : null;
};
