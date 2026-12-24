import { STAFF_STATE } from "./auth.ts";
import { recordPages, sweepAll, test } from "./sideways.ts";

/**
 * The main record pages, each with every one of its tabs, fit the screen (`sideways.ts`). The
 * file's name puts it in CI's second shard.
 */
test.use({ storageState: STAFF_STATE });
for (const [i, half] of [
  [0, 6],
  [6, 12],
].entries()) {
  test(`record pages and their tabs, part ${i + 1}, do not scroll sideways`, async ({
    page,
    records,
  }) => {
    const paths = recordPages(records).slice(...half);
    test.setTimeout(paths.length * 90_000);
    await sweepAll(page, `records ${i + 1}`, paths);
  });
}
