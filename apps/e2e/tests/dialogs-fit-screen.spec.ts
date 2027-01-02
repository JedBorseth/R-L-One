import { loaded } from "./office-helpers.ts";
import {
  type Finding,
  finish,
  measureSizes,
  open,
  overlays,
  screenGroups,
  sweepAll,
  test,
} from "./sideways.ts";

test("dialogs, side sheets and the command menu do not scroll sideways", async ({
  page,
  records,
}) => {
  const all = overlays(records);
  test.setTimeout(all.length * 45_000);
  const findings: Array<Finding> = [];
  for (const overlay of all) {
    await test.step(overlay.name, async () => {
      await open(page, overlay.path);
      await overlay.show(page);
      await loaded(page);
      await measureSizes(page, `${overlay.path} (${overlay.name})`, findings, { sidebar: false });
    });
  }
  finish("overlays", findings);
});

for (const { name, paths } of screenGroups(0, 2)) {
  test(`${name} do not scroll sideways`, async ({ page }) => {
    test.setTimeout(paths.length * 45_000);
    await sweepAll(page, name, paths);
  });
}
