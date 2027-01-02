import { pageAs } from "./auth.ts";
import { expect, test } from "./fixtures.ts";
import { newCustomer, sendButton } from "./quotes-helpers.ts";
import { linksTo, openDialog, panelNamed, press, rowWith, says } from "./screen.ts";

const SOURCE = "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx";

test("an item converted by AI is approved only once someone has checked it", async ({
  page,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  const spec = await rpc.createSpec({
    customerCode: code,
    description: `ZZ AI item ${code}`,
    aiConversion: {
      sourceFile: SOURCE,
      confidence: "low",
      notes: "Board grade guessed from the 32C column.",
    },
  });
  await rpc.setSpecQtyBreaks({ specNo: spec.specNo, breaks: [{ quantity: 500, priceEach: 1.25 }] });

  // The catalogue marks it, and filters to the items waiting for a check.
  await page.goto("/specs?ai=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = rowWith(page, spec.specNo);
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/specs/${spec.specNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await says(
    notice,
    "Converted by AI, not checked yet",
    SOURCE,
    "low confidence",
    "Board grade guessed from the 32C column.",
  );

  // Approval waits for the check.
  const approve = await openDialog(page, "Approve", undefined, { exact: true });
  await expect(approve).toContainText("Checked after AI conversion.");
  await expect(approve.getByRole("button", { name: "Approve anyway" })).toBeDisabled();
  await press(approve, "Cancel");

  await press(notice, "Mark checked");
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(SOURCE);
  await press(confirm, "Mark checked");
  await expect(notice).toBeHidden();
  await expect(page.getByText(`Converted by AI from ${SOURCE}`)).toBeVisible();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await expect(page.getByRole("list", { name: "Item history" })).toContainText(
    "AI conversion checked",
  );

  const again = await openDialog(page, "Approve", undefined, { exact: true });
  await expect(again).not.toContainText("Checked after AI conversion");
  await press(again, "Approve anyway");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
});

test("a quote converted by AI goes nowhere until someone has checked it", async ({ page, rpc }) => {
  const { code } = await newCustomer(rpc);
  const quote = await rpc.createQuote({
    quoteType: "custom",
    customerCode: code,
    title: `ZZ AI quote ${code}`,
    aiConversion: { sourceFile: "ZZ Quotes/ZZ2 Pads.pdf", confidence: "medium" },
  });

  // Looked for among the items, it is found in the quotes; it is nobody's draft yet.
  await page.goto(`/specs?q=${code}`);
  await page.getByRole("link", { name: "Look for it in quotes" }).click();
  await expect(page).toHaveURL(/\/quotes\?/);
  await expect(rowWith(page, quote.reference)).toBeVisible();
  await page.goto(`/quotes?tab=draft&q=${code}`);
  await expect(page.getByText("No quotes match")).toBeVisible();

  // The list has a tab for the quotes waiting for a check.
  await page.goto("/quotes?tab=ai");
  const row = rowWith(page, quote.reference);
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/quotes/${quote.quoteNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await says(notice, "Converted by AI, not checked yet", "ZZ Quotes/ZZ2 Pads.pdf");
  await expect(sendButton(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Convert to order" })).toBeDisabled();

  await press(notice, "Mark checked");
  await press(page.getByRole("alertdialog"), "Mark checked");
  await expect(notice).toBeHidden();
  await expect(page.getByText("Converted by AI from ZZ Quotes/ZZ2 Pads.pdf")).toBeVisible();
});

test("an old quote keeps its original file beside it while it is checked", async ({
  page,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  const quote = await rpc.createQuote({
    quoteType: "custom",
    customerCode: code,
    title: `ZZ old quote ${code}`,
    aiConversion: {
      sourceFile: `04 Quotes/Z/ZZ Quotes ${code} - 2026/Actualized/ZZ3 Box/ZZ3 Docket.pdf`,
      confidence: "medium",
    },
  });
  await page.goto(`/quotes/${quote.quoteNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Its original quote isn't attached yet");
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  await page.getByLabel("Upload original quote").setInputFiles({
    name: "ZZ3 Docket.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% ZZ old docket\n"),
  });
  await expect(page.getByRole("list", { name: "Original quote" })).toContainText("ZZ3 Docket.pdf");
  await linksTo(notice, "Open original quote", /^\/files\/attachments\/\d+$/);
});

test("an imported item opens its original quote, which the shop floor never sees", async ({
  page,
  request,
  browser,
  rpc,
}) => {
  const { code } = await newCustomer(rpc);
  const source = `04 Quotes/Z/ZZ Quotes ${code} - 2026/Actualized/ZZ1 Box/ZZ1 NEW Docket.pdf`;
  const spec = await rpc.createSpec({
    customerCode: code,
    description: `ZZ imported item ${code}`,
    aiConversion: { sourceFile: source, confidence: "medium" },
  });

  // None attached yet: the item is on the list to attach by hand.
  await page.goto("/specs?noquote=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(rowWith(page, spec.specNo)).toBeVisible();
  await page.goto(`/specs/${spec.specNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Its original quote isn't attached yet");

  // Attached by hand under Original quote, it opens from the notice in one click.
  await page.getByRole("tab", { name: "Documents", exact: true }).click();
  const original = panelNamed(page, "Original quote", { exact: true });
  await original.getByLabel("Upload original quote").setInputFiles({
    name: "ZZ1 NEW Docket.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% ZZ old docket\n"),
  });
  await expect(original.getByRole("list", { name: "Original quote" })).toContainText(
    "ZZ1 NEW Docket.pdf",
  );
  const files = panelNamed(page, "Files", { exact: true });
  await expect(files).toContainText("No files yet");
  const open = notice.getByRole("link", { name: "Open original quote" });
  await expect(open).toHaveAttribute("href", /^\/files\/attachments\/\d+$/);
  const href = (await open.getAttribute("href")) ?? "";
  const opened = await request.get(href);
  expect(opened.status()).toBe(200);
  expect((await opened.body()).toString()).toContain("ZZ old docket");

  await page.goto("/specs?noquote=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  await expect(page.getByText("No items match")).toBeVisible();

  // The shop floor sees the item's other files, but not this one, and can't open it.
  const floor = await pageAs(browser, ["shopfloor"]);
  try {
    await floor.goto(`/specs/${spec.specNo}`);
    await expect(floor.getByRole("region", { name: "AI conversion" })).toBeVisible();
    await expect(floor.getByRole("link", { name: "Open original quote" })).toHaveCount(0);
    await floor.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(floor.getByRole("heading", { name: "Original quote", exact: true })).toHaveCount(
      0,
    );
    // The AI notice still names the source path, as it always has; no file row lists it.
    await expect(floor.getByRole("listitem").filter({ hasText: "ZZ1 NEW Docket.pdf" })).toHaveCount(
      0,
    );
    const floorFiles = floor.locator("section").filter({
      has: floor.getByRole("heading", { name: "Files", exact: true }),
    });
    await expect(floorFiles).toContainText("No files.");
    const refused = await floor.request.get(href);
    expect(refused.status()).toBe(404);
  } finally {
    await floor.close();
  }
});
