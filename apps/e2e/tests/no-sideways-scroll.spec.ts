import { STAFF_STATE } from "./auth.ts";
import {
  type Finding,
  finish,
  loaded,
  measureSizes,
  open,
  overlays,
  sidebarScreens,
  sweep,
  test,
} from "./sideways.ts";

/** Every sidebar screen, and the dialogs and side sheets, fit the screen (`sideways.ts`). */
test.use({ storageState: STAFF_STATE });

/** Screens per test, so CI's shards share them out. */
const PER_TEST = 12;
const screens = sidebarScreens();
const groups: Array<ReadonlyArray<string>> = [];
for (let i = 0; i < screens.length; i += PER_TEST) groups.push(screens.slice(i, i + PER_TEST));

for (const group of groups) {
  const name = `${group[0]} and the next ${group.length - 1} screens`;
  test(`${name} do not scroll sideways`, async ({ page }) => {
    test.setTimeout(group.length * 45_000);
    const findings: Array<Finding> = [];
    for (const path of group) await test.step(path, () => sweep(page, path, findings));
    finish(name, findings);
  });
}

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
