import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newCustomer, rpc } from "./quotes-helpers.ts";

/**
 * Items and quotes an AI read from an old file wait for someone to check them: nothing
 * approves, sends or converts them before then (docs/orderline-departures.md, "AI-converted
 * items and quotes"). Made-up ZZ data only.
 */

test.use({ storageState: STAFF_STATE });

const SOURCE = "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx";

test("an item converted by AI is approved only once someone has checked it", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ AI item ${code}`,
    aiConversion: {
      sourceFile: SOURCE,
      confidence: "low",
      notes: "Board grade guessed from the 32C column.",
    },
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 1.25 }],
  });

  // The catalogue marks it, and filters to the items waiting for a check.
  await page.goto("/specs?ai=true");
  await page.getByRole("textbox", { name: "Search" }).fill(code);
  const row = page.getByRole("row").filter({ hasText: spec.specNo });
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/specs/${spec.specNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Converted by AI, not checked yet");
  await expect(notice).toContainText(SOURCE);
  await expect(notice).toContainText("low confidence");
  await expect(notice).toContainText("Board grade guessed from the 32C column.");

  // Approval waits for the check.
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const approve = page.getByRole("dialog");
  await expect(approve).toContainText("Checked after AI conversion.");
  await expect(approve.getByRole("button", { name: "Approve anyway" })).toBeDisabled();
  await approve.getByRole("button", { name: "Cancel" }).click();

  await notice.getByRole("button", { name: "Mark checked" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(SOURCE);
  await confirm.getByRole("button", { name: "Mark checked" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByText(`Converted by AI from ${SOURCE}`)).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByRole("list", { name: "Item history" })).toContainText(
    "AI conversion checked",
  );

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const again = page.getByRole("dialog");
  await expect(again).not.toContainText("Checked after AI conversion");
  await again.getByRole("button", { name: "Approve anyway" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Approved");
});

test("a quote converted by AI goes nowhere until someone has checked it", async ({
  page,
  request,
}) => {
  const { code } = await newCustomer(request);
  const quote = await rpc<{ quoteNo: number; reference: string }>(request, "createQuote", {
    quoteType: "custom",
    customerCode: code,
    title: `ZZ AI quote ${code}`,
    aiConversion: { sourceFile: "ZZ Quotes/ZZ2 Pads.pdf", confidence: "medium" },
  });

  // The list has a tab for the quotes waiting for a check.
  await page.goto("/quotes?tab=ai");
  const row = page.getByRole("row").filter({ hasText: quote.reference });
  await expect(row).toContainText("AI, not checked");

  await page.goto(`/quotes/${quote.quoteNo}`);
  const notice = page.getByRole("region", { name: "AI conversion" });
  await expect(notice).toContainText("Converted by AI, not checked yet");
  await expect(notice).toContainText("ZZ Quotes/ZZ2 Pads.pdf");
  await expect(page.getByRole("button", { name: "Mark sent" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Convert to order" })).toBeDisabled();

  await notice.getByRole("button", { name: "Mark checked" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mark checked" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByText("Converted by AI from ZZ Quotes/ZZ2 Pads.pdf")).toBeVisible();
});
