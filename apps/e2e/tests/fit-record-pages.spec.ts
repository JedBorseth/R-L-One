import { recordPages, sweepAll, test } from "./sideways.ts";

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
