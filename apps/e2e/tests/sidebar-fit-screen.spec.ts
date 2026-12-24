import { STAFF_STATE } from "./auth.ts";
import { screenGroups, sweepAll, test } from "./sideways.ts";

/**
 * The rest of the sidebar screens fit the screen (`sideways.ts`). The file's name puts it in
 * CI's last shard.
 */
test.use({ storageState: STAFF_STATE });

for (const { name, paths } of screenGroups(5)) {
  test(`${name} do not scroll sideways`, async ({ page }) => {
    test.setTimeout(paths.length * 45_000);
    await sweepAll(page, name, paths);
  });
}
