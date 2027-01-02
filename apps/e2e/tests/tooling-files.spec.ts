import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { testCode } from "./quotes-helpers.ts";
import { CARTON, closeWith, customerNamed } from "./records.ts";
import { openDialog, openPage, panelNamed, press, rowWith } from "./screen.ts";

/**
 * Die types on Setup (Trello card 88), and the files and items of a die (Trello card
 * 85): uploading a CAD drawing and a PDF to a die, linking it to an item, and seeing the die's
 * files on the item's Documents tab. Made-up ZZ records only.
 */

// Wide enough for every column: a narrower list leaves out its reference columns.
test.use({ viewport: { width: 1920, height: 900 } });

const pdf = Buffer.from("%PDF-1.4\n% ZZ die drawing\n");
const dxf = Buffer.from("0\nSECTION\n0\nEOF\n");

async function openRegister(page: Page, path: string, heading: string) {
  await openPage(page, path, heading);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test('die types: the die form offers 66" Rotary and Pioneer, and a type added, renamed, moved and retired on Setup', async ({
  page,
}) => {
  const name = `ZZ Cutter ${testCode(6)}`;
  const renamed = `${name} B`;

  await openPage(page, "/setup/die-types", "Die types");
  await expect(rowWith(page, '66" Rotary')).toContainText("Active");

  const create = await openDialog(page, "New die type", "New die type");
  await create.getByLabel("Name").fill(name);
  await closeWith(create, "Add die type");
  const row = rowWith(page, name);
  await expect(row).toContainText("Active");

  // A second type can't take the same name.
  const again = await openDialog(page, "New die type", "New die type");
  await again.getByLabel("Name").fill(name.toUpperCase());
  await press(again, "Add die type");
  await expect(again.getByRole("alert")).toContainText("There is already a die type called");
  // The name typed is not thrown away without asking.
  await page.keyboard.press("Escape");
  await press(page, "Discard", { exact: true });
  await expect(again).toBeHidden();

  const rename = await openDialog(row, `Rename ${name}`, `Rename ${name}`);
  await rename.getByLabel("Name").fill(renamed);
  await closeWith(rename, "Save");
  const renamedRow = rowWith(page, renamed);
  await expect(renamedRow).toBeVisible();

  // New types go last; moving it up puts it before the one above.
  await expect(renamedRow.getByRole("button", { name: `Move ${renamed} down` })).toBeDisabled();
  await press(renamedRow, `Move ${renamed} up`);
  await expect(renamedRow.getByRole("button", { name: `Move ${renamed} down` })).toBeEnabled();

  // The die form offers it, and the seeded types.
  await openRegister(page, "/tooling/dies", "Dies");
  const form = await openDialog(page, "New die", "New die");
  await form.getByLabel("Die type").click();
  await expect(page.getByRole("option", { name: '66" Rotary' })).toBeVisible();
  await expect(page.getByRole("option", { name: "Pioneer" })).toBeVisible();
  await expect(page.getByRole("option", { name: renamed })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Retired, it is no longer offered.
  await page.goto("/setup/die-types");
  await press(rowWith(page, renamed), `Retire ${renamed}`);
  await expect(rowWith(page, renamed)).toContainText("Retired");
  await openRegister(page, "/tooling/dies", "Dies");
  await press(page, "New die");
  await page.getByRole("dialog", { name: "New die" }).getByLabel("Die type").click();
  await expect(page.getByRole("option", { name: "Pioneer" })).toBeVisible();
  await expect(page.getByRole("option", { name: renamed })).toHaveCount(0);
});

test("a die keeps its CAD and PDF files, links to an item, and the item shows its files", async ({
  page,
  rpc,
}) => {
  const number = `${testCode(8)}-0`;
  const die = await rpc.createTooling({
    kind: "die",
    number,
    dieType: "pioneer",
    location: "ZZ Shelf 2 C",
  });
  const code = await customerNamed(rpc, "ZZ Die Files");
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ die files carton",
    ...CARTON,
  });

  try {
    await openRegister(page, "/tooling/dies", "Dies");
    await page.getByLabel("Search").fill(number);
    const row = rowWith(page, number);
    await expect(row).toContainText("Pioneer");

    // The paperclip opens its files, not the edit form.
    const dialog = await openDialog(row, `Files for ${number}`, `Die ${number}`);
    await expect(page.getByRole("dialog", { name: `Edit ${number}` })).toHaveCount(0);
    await expect(dialog.getByText("No files yet")).toBeVisible();
    await dialog.getByLabel("Files to upload").setInputFiles([
      { name: "ZZ die.dxf", mimeType: "application/octet-stream", buffer: dxf },
      { name: "ZZ die drawing.pdf", mimeType: "application/pdf", buffer: pdf },
    ]);
    await expect(page.getByText("2 files uploaded")).toBeVisible();
    const files = dialog.getByRole("list", { name: "Files" });
    await expect(files.getByRole("listitem")).toHaveCount(2);
    await expect(dialog.getByRole("button", { name: "Open ZZ die drawing.pdf" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Download ZZ die.dxf" })).toBeVisible();

    // Link it to the item.
    await expect(dialog.getByText("No items name it yet.")).toBeVisible();
    await dialog.getByLabel("Link an item").fill(spec.specNo.toLowerCase());
    await press(dialog, "Link item");
    await expect(dialog.getByRole("link", { name: spec.specNo })).toBeVisible();
    await expect(dialog).toContainText(`ZZ Die Files ${code}`);
    await page.keyboard.press("Escape");
    await expect(row.getByRole("button", { name: `Files for ${number}` })).toContainText("2");
    await expect(row.getByRole("link", { name: spec.specNo })).toBeVisible();

    // The item's Documents tab shows the die's files.
    await page.goto(`/specs/${spec.specNo}`);
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    const panel = panelNamed(page, `Die ${number} files`);
    await expect(panel.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
    await expect(panel).toContainText("ZZ die.dxf");

    // Unlinked, the item no longer names it.
    await openRegister(page, "/tooling/dies", "Dies");
    await page.getByLabel("Search").fill(number);
    await press(row, `Files for ${number}`);
    await press(dialog, `Take ${number} off ${spec.specNo}`);
    await expect(dialog.getByText("No items name it yet.")).toBeVisible();
  } finally {
    await rpc.retireTooling({ id: die.id });
  }
});
