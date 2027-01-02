import { screenGroups, sweepAll, test } from "./sideways.ts";

for (const { name, paths } of screenGroups(5)) {
  test(`${name} do not scroll sideways`, async ({ page }) => {
    test.setTimeout(paths.length * 45_000);
    await sweepAll(page, name, paths);
  });
}
