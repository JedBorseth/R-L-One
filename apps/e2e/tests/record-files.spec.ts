import { readFile } from "node:fs/promises";
import { expect, test } from "./fixtures.ts";
import { closeWith } from "./records.ts";
import { fillIn, openDialog, panelNamed, press } from "./screen.ts";
import { testCode } from "./test-codes.ts";

const pdf = Buffer.from("%PDF-1.4\n% ZZ test drawing\n");
// A 1×1 PNG, so the viewer has a real picture to show.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("uploads, opens, downloads, renames and deletes files on a record", async ({ page, rpc }) => {
  const code = testCode("F");
  await rpc.createSupplier({ code, name: "ZZ Files Supplier" });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Files Supplier" })).toBeVisible();

  const panel = panelNamed(page, "Files", { exact: true });
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  await expect(panel.getByText("No files yet")).toBeVisible();

  // The Upload files button opens a picker; several files go at once.
  await panel.getByLabel("Files to upload").setInputFiles([
    { name: "dieline.pdf", mimeType: "application/pdf", buffer: pdf },
    { name: "sample.png", mimeType: "image/png", buffer: png },
  ]);
  await expect(page.getByText("2 files uploaded")).toBeVisible();
  const files = panel.getByRole("list", { name: "Files" });
  await expect(files.getByRole("listitem")).toHaveCount(2);
  await expect(files.getByRole("listitem").filter({ hasText: "dieline.pdf" })).toContainText(
    "1 KB",
  );

  // A file dropped on the panel uploads too; artwork with no browser type is accepted.
  const drop = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["0\nSECTION\n0\nEOF\n"], "die.dxf"));
    return transfer;
  });
  await panel.dispatchEvent("drop", { dataTransfer: drop });
  await expect(files.getByRole("listitem")).toHaveCount(3);
  await expect(files.getByRole("listitem").first()).toContainText("die.dxf");

  // A kind of file RL One doesn't keep is refused before it is sent.
  await panel.getByLabel("Files to upload").setInputFiles({
    name: "tool.exe",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("MZ"),
  });
  await expect(panel.getByRole("alert")).toContainText("tool.exe isn't a kind of file");
  await expect(files.getByRole("listitem")).toHaveCount(3);

  // A picture opens in place.
  const viewer = await openDialog(panel, "Open sample.png", "sample.png");
  await expect(viewer.getByRole("img", { name: "sample.png" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // Download saves the file as uploaded.
  const downloading = page.waitForEvent("download");
  await panel.getByRole("link", { name: "Download dieline.pdf" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("dieline.pdf");
  expect(await readFile(await download.path())).toEqual(pdf);

  // Rename it and add a note.
  const form = await openDialog(panel, "Rename dieline.pdf", "Rename or add a note");
  await fillIn(form, { Name: "ZZ dieline rev B.pdf", Note: "Approved by the customer" });
  await closeWith(form, "Save");
  const renamed = files.getByRole("listitem").filter({ hasText: "ZZ dieline rev B.pdf" });
  await expect(renamed).toContainText("Approved by the customer");

  // Delete asks first.
  await press(panel, "Delete ZZ dieline rev B.pdf");
  const confirm = page.getByRole("alertdialog", { name: "Delete ZZ dieline rev B.pdf?" });
  await closeWith(confirm, "Delete file");
  await expect(files.getByRole("listitem")).toHaveCount(2);
  await expect(renamed).toHaveCount(0);

  // The files, and the tab, are still there after a reload.
  await page.reload();
  await expect(
    page.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "die.dxf" }),
  ).toBeVisible();
});

test("keeps a file bigger than a database row could hold", async ({ page, rpc }) => {
  const code = testCode("F");
  await rpc.createSupplier({ code, name: "ZZ Big Files Supplier" });
  await page.goto(`/suppliers/${code}?tab=documents`);
  const panel = panelNamed(page, "Files", { exact: true });
  await expect(panel.getByText("No files yet")).toBeVisible();

  // 12 MB: over the 10 MB a file could be when it was kept in Postgres.
  const big = Buffer.alloc(12 * 1024 * 1024, 0x20);
  pdf.copy(big);
  await panel.getByLabel("Files to upload").setInputFiles({
    name: "print-ready.pdf",
    mimeType: "application/pdf",
    buffer: big,
  });
  await expect(page.getByText("File uploaded")).toBeVisible({ timeout: 60_000 });
  const files = panel.getByRole("list", { name: "Files" });
  await expect(files.getByRole("listitem")).toContainText("12.0 MB");

  const downloading = page.waitForEvent("download");
  await panel.getByRole("link", { name: "Download print-ready.pdf" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("print-ready.pdf");
  expect((await readFile(await download.path())).equals(big)).toBe(true);
});
