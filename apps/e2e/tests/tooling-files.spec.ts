import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * Die types on Setup (Trello card 88), and the files and items of a die or plate (Trello card
 * 85): uploading a CAD drawing and a PDF to a die, linking it to an item, and seeing the die's
 * files on the item's Documents tab. Made-up ZZ records only.
 */

test.use({ storageState: STAFF_STATE });

const pdf = Buffer.from("%PDF-1.4\n% ZZ die drawing\n");
const dxf = Buffer.from("0\nSECTION\n0\nEOF\n");

async function openRegister(page: Page, path: string, heading: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

test('die types: the die form offers 66" Rotary and Pioneer, and a type added, renamed, moved and retired on Setup', async ({
  page,
}) => {
  const name = `ZZ Cutter ${testCode(6)}`;
  const renamed = `${name} B`;

  await page.goto("/setup/die-types");
  await expect(page.getByRole("heading", { name: "Die types", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("row").filter({ hasText: '66" Rotary' })).toContainText("Active");
  await expect(page.getByRole("row").filter({ hasText: "Pioneer" })).toContainText("Active");
  await expect(page.getByRole("row").filter({ hasText: "Jumbo" })).toContainText("Retired");

  await page.getByRole("button", { name: "New die type" }).click();
  const create = page.getByRole("dialog", { name: "New die type" });
  await create.getByLabel("Name").fill(name);
  await create.getByRole("button", { name: "Add die type" }).click();
  await expect(create).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Active");

  // A second type can't take the same name.
  await page.getByRole("button", { name: "New die type" }).click();
  const again = page.getByRole("dialog", { name: "New die type" });
  await again.getByLabel("Name").fill(name.toUpperCase());
  await again.getByRole("button", { name: "Add die type" }).click();
  await expect(again.getByRole("alert")).toContainText("There is already a die type called");
  await page.keyboard.press("Escape");

  await row.getByRole("button", { name: `Rename ${name}` }).click();
  const rename = page.getByRole("dialog", { name: `Rename ${name}` });
  await rename.getByLabel("Name").fill(renamed);
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(rename).toBeHidden();
  const renamedRow = page.getByRole("row").filter({ hasText: renamed });
  await expect(renamedRow).toBeVisible();

  // New types go last; moving it up puts it before the one above.
  await expect(renamedRow.getByRole("button", { name: `Move ${renamed} down` })).toBeDisabled();
  await renamedRow.getByRole("button", { name: `Move ${renamed} up` }).click();
  await expect(renamedRow.getByRole("button", { name: `Move ${renamed} down` })).toBeEnabled();

  // The die form offers it, and the seeded types, but not Jumbo.
  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByRole("button", { name: "New die" }).click();
  const form = page.getByRole("dialog", { name: "New die" });
  await form.getByLabel("Die type").click();
  await expect(page.getByRole("option", { name: '66" Rotary' })).toBeVisible();
  await expect(page.getByRole("option", { name: "Pioneer" })).toBeVisible();
  await expect(page.getByRole("option", { name: renamed })).toBeVisible();
  await expect(page.getByRole("option", { name: "Jumbo" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Retired, it is no longer offered.
  await page.goto("/setup/die-types");
  await page
    .getByRole("row")
    .filter({ hasText: renamed })
    .getByRole("button", { name: `Retire ${renamed}` })
    .click();
  await expect(page.getByRole("row").filter({ hasText: renamed })).toContainText("Retired");
  await openRegister(page, "/tooling/dies", "Dies");
  await page.getByRole("button", { name: "New die" }).click();
  await page.getByRole("dialog", { name: "New die" }).getByLabel("Die type").click();
  await expect(page.getByRole("option", { name: "Pioneer" })).toBeVisible();
  await expect(page.getByRole("option", { name: renamed })).toHaveCount(0);
});

test("a die keeps its CAD and PDF files, links to an item, and the item shows its files", async ({
  page,
  request,
}) => {
  const number = `${testCode(8)}-0`;
  const die = await rpc<{ id: number }>(request, "createTooling", {
    kind: "die",
    number,
    dieType: "pioneer",
    location: "ZZ Shelf 2 C",
  });
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Die Files ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ die files carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });

  try {
    await openRegister(page, "/tooling/dies", "Dies");
    await page.getByLabel("Search").fill(number);
    const row = page.getByRole("row").filter({ hasText: number });
    await expect(row).toContainText("Pioneer");

    // The paperclip opens its files, not the edit form.
    await row.getByRole("button", { name: `Files for ${number}` }).click();
    const dialog = page.getByRole("dialog", { name: `Die ${number}` });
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
    await dialog.getByRole("button", { name: "Link item" }).click();
    await expect(dialog.getByRole("link", { name: spec.specNo })).toBeVisible();
    await expect(dialog).toContainText(`ZZ Die Files ${code}`);
    await page.keyboard.press("Escape");
    await expect(row.getByRole("button", { name: `Files for ${number}` })).toContainText("2");
    await expect(row.getByRole("link", { name: spec.specNo })).toBeVisible();

    // The item's Documents tab shows the die's files.
    await page.goto(`/specs/${spec.specNo}`);
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    const panel = page.locator("section").filter({
      has: page.getByRole("heading", { name: `Die ${number} files` }),
    });
    await expect(panel.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
    await expect(panel).toContainText("ZZ die.dxf");

    // Unlinked, the item no longer names it.
    await openRegister(page, "/tooling/dies", "Dies");
    await page.getByLabel("Search").fill(number);
    await row.getByRole("button", { name: `Files for ${number}` }).click();
    await dialog.getByRole("button", { name: `Take ${number} off ${spec.specNo}` }).click();
    await expect(dialog.getByText("No items name it yet.")).toBeVisible();
  } finally {
    await rpc(request, "retireTooling", { id: die.id });
  }
});

test("a printing plate keeps its files too", async ({ page, request }) => {
  const number = testCode(10);
  const plate = await rpc<{ id: number }>(request, "createTooling", { kind: "plate", number });
  try {
    await openRegister(page, "/tooling/plates", "Printing plates");
    await page.getByLabel("Search").fill(number);
    const row = page.getByRole("row").filter({ hasText: number });
    await row.getByRole("button", { name: `Files for ${number}` }).click();
    const dialog = page.getByRole("dialog", { name: `Plate ${number}` });
    await dialog.getByLabel("Files to upload").setInputFiles({
      name: "ZZ plate proof.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await expect(page.getByText("File uploaded")).toBeVisible();
    await expect(dialog.getByRole("list", { name: "Files" })).toContainText("ZZ plate proof.pdf");

    await dialog.getByRole("button", { name: "Delete ZZ plate proof.pdf" }).click();
    await page.getByRole("button", { name: "Delete file" }).click();
    await expect(dialog.getByText("No files yet")).toBeVisible();
  } finally {
    await rpc(request, "retireTooling", { id: plate.id });
  }
});
