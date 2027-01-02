import { expect, test } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";
import { isPressed } from "./quotes-helpers.ts";
import { openDialog, press } from "./screen.ts";
import { testCode } from "./test-codes.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Item flags (Setup > Item flags; Trello card 70). The test adds its own ZZ flag, gives it to
 * one item and to the Kitted type, sees it next to the item, its order line and its job, and
 * deletes it at the end, so other tests never see it.
 */
test("adds a flag, gives it to an item and a type, and shows it wherever the item is listed", async ({
  page,
  rpc,
}) => {
  const name = testCode("F", 10);
  const { specNo, orderNo, woNo } = await newJob(rpc);

  try {
    // Setup > Item flags: a new flag in a colour another flag may already have.
    await page.goto("/setup/item-flags");
    await expect(page.getByRole("heading", { name: "Item flags" })).toBeVisible();
    // The shop's Trello labels are there from the start.
    await expect(page.getByRole("button", { name: "Edit Partition" })).toBeVisible();
    const dialog = await openDialog(page, "New flag", "New flag");
    await dialog.getByLabel("Name").fill(name);
    await press(dialog, "Teal");
    await press(dialog, "Add flag");
    await expect(page.getByText(`${name} added`)).toBeVisible();
    await expect(page.getByRole("button", { name: `Edit ${name}` })).toBeVisible();

    // Give it to the Kitted type, then take it off again.
    const kitted = page.getByRole("group", { name: "Kitted" });
    const toggle = kitted.getByRole("button", { name });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    // On the item's page: add it as one of the item's own flags.
    await page.goto(`/specs/${specNo}`);
    await press(page, "Flags", { exact: true });
    const own = page.getByRole("group", { name: "This item's own flags" });
    await press(own, name);
    await isPressed(own, name);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("img", { name }).first()).toBeVisible();

    // Its order line, its job and the jobs list show it too.
    await page.goto(`/orders/${orderNo}`);
    await expect(page.getByRole("img", { name }).first()).toBeVisible();
    await page.goto(`/production/${woNo}`);
    await expect(page.getByRole("img", { name }).first()).toBeVisible();
    await page.goto(`/specs?q=${specNo}`);
    await expect(page.getByRole("img", { name }).first()).toBeVisible();
  } finally {
    const setup = await rpc.listItemFlags();
    const mine = setup.flags.find((f) => f.name === name);
    if (mine) await rpc.deleteItemFlag({ id: mine.id });
  }
});
