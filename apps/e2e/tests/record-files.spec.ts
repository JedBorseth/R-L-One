import { readFile } from "node:fs/promises";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { testCode } from "./test-codes.ts";

test.use({ storageState: STAFF_STATE });

/** Calls one RPC the way the web app does (JSON over POST /rpc) and returns its value. */
async function rpc<A>(request: APIRequestContext, tag: string, payload: unknown): Promise<A> {
  const response = await request.post("/rpc", {
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  expect(response.status(), await response.text()).toBe(200);
  const [message] = (await response.json()) as Array<{
    exit: { _tag: string; value: A; cause?: unknown };
  }>;
  expect(message?.exit._tag, JSON.stringify(message)).toBe("Success");
  return message?.exit.value as A;
}

const pdf = Buffer.from("%PDF-1.4\n% ZZ test drawing\n");
// A 1×1 PNG, so the viewer has a real picture to show.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("uploads, opens, downloads, renames and deletes files on a record", async ({
  page,
  request,
}) => {
  const code = testCode("F");
  await rpc(request, "createSupplier", { code, name: "ZZ Files Supplier" });
  await page.goto(`/suppliers/${code}`);
  await expect(page.getByRole("heading", { name: "ZZ Files Supplier" })).toBeVisible({
    timeout: 30_000,
  });

  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Files", exact: true }),
  });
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
  await panel.getByRole("button", { name: "Open sample.png" }).click();
  const viewer = page.getByRole("dialog", { name: "sample.png" });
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
  await panel.getByRole("button", { name: "Rename dieline.pdf" }).click();
  const form = page.getByRole("dialog", { name: "Rename or add a note" });
  await form.getByLabel("Name").fill("ZZ dieline rev B.pdf");
  await form.getByLabel("Note").fill("Approved by the customer");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();
  const renamed = files.getByRole("listitem").filter({ hasText: "ZZ dieline rev B.pdf" });
  await expect(renamed).toContainText("Approved by the customer");

  // Delete asks first.
  await panel.getByRole("button", { name: "Delete ZZ dieline rev B.pdf" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete ZZ dieline rev B.pdf?" });
  await confirm.getByRole("button", { name: "Delete file" }).click();
  await expect(confirm).toBeHidden();
  await expect(files.getByRole("listitem")).toHaveCount(2);
  await expect(renamed).toHaveCount(0);

  // The tab says how many there are. The files, and the tab, are still there after a reload.
  await expect(page.getByRole("tab", { name: "Documents, 2" })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "die.dxf" }),
  ).toBeVisible({ timeout: 30_000 });
});

test("keeps a file bigger than a database row could hold", async ({ page, request }) => {
  const code = testCode("F");
  await rpc(request, "createSupplier", { code, name: "ZZ Big Files Supplier" });
  await page.goto(`/suppliers/${code}?tab=documents`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Files", exact: true }),
  });
  await expect(panel.getByText("No files yet")).toBeVisible({ timeout: 30_000 });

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
