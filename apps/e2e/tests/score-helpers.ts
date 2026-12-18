import type { Locator } from "@playwright/test";

/**
 * Types one way's scores on Edit item, a row each: clears the rows there are, then adds a
 * row per part. `label` is the list's name, e.g. "Mill scores" or "Component 2 cross scores".
 */
export async function fillScores(scope: Locator, label: string, parts: ReadonlyArray<string>) {
  const list = scope.getByRole("group", { name: label, exact: true });
  const remove = list.getByRole("button", { name: /^Delete score/ });
  while ((await remove.count()) > 0) await remove.first().click();
  for (const [i, part] of parts.entries()) {
    await scope.getByRole("button", { name: `Add score to ${label}`, exact: true }).click();
    await scope.getByLabel(`${label}, score ${i + 1} (in)`, { exact: true }).fill(part);
  }
}

/** One score row's field. */
export const scoreField = (scope: Locator, label: string, n: number) =>
  scope.getByLabel(`${label}, score ${n} (in)`, { exact: true });
