import { STAFF_STATE } from "./auth.ts";
import { type Finding, finish, recordPages, sweep, test } from "./sideways.ts";

/**
 * The main record pages, each with every one of its tabs, fit the screen (`sideways.ts`). A file
 * of their own, apart from `no-sideways-scroll.spec.ts`, so CI's shards share the work.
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
    const findings: Array<Finding> = [];
    for (const path of paths) await test.step(path, () => sweep(page, path, findings));
    finish(`records ${i + 1}`, findings);
  });
}
