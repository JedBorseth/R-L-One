import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { newCustomer, newQuote } from "./quotes-helpers.ts";
import { choose, openDialog, press } from "./screen.ts";

test("prints several of a customer's quotes on one copy and marks them sent together", async ({
  page,
  rpc,
}) => {
  const customer = await newCustomer(rpc);
  const first = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ batch one",
  });
  const second = await newQuote(rpc, {
    quoteType: "partition",
    customerCode: customer.code,
    title: "ZZ batch two",
  });

  await page.goto(`/quotes/${first.quoteNo}/print`);
  await page.getByRole("link", { name: "Add more quotes" }).click();
  // A lone number is written as a quoted JSON string (`nos=%2213%22`).
  await expect(page).toHaveURL(new RegExp(`/quotes/print\\?nos=(%22)?${first.quoteNo}(%22)?$`));
  const one = await downloadPdf(page);
  expect(one.text).toContain(first.reference);
  expect(one.text).not.toContain(second.reference);

  // Add the customer's other open quote from the picker.
  await choose(page, "Add another quote", new RegExp(second.reference));
  await expect(page).toHaveURL(new RegExp(`nos=${first.quoteNo}(%2C|,)${second.quoteNo}$`));
  await expect(
    page.getByText(/This customer has no other quotes that can go on the document/),
  ).toBeVisible();

  // The PDF is made again with both, each on a page of its own.
  await expect
    .poll(async () => (await downloadPdf(page)).pages, { timeout: 30_000 })
    .toEqual([expect.stringContaining(first.reference), expect.stringContaining(second.reference)]);
  expect((await downloadPdf(page)).text).toContain(customer.name);

  // Reorder: the second quote moves first.
  await press(page, `Move quote ${second.reference} earlier`);
  await expect(page).toHaveURL(new RegExp(`nos=${second.quoteNo}(%2C|,)${first.quoteNo}$`));
  await expect(
    page.getByRole("button", { name: `Move quote ${second.reference} earlier` }),
  ).toBeDisabled();
  await expect
    .poll(async () => (await downloadPdf(page)).pages[0], { timeout: 30_000 })
    .toContain(second.reference);

  // Both drafts are marked sent in one go.
  const mark = await openDialog(page, "Mark 2 sent", "Mark 2 quotes sent");
  await choose(mark, "How", "By phone");
  await press(mark, "Mark sent");
  await expect(page.getByText("2 quotes marked sent")).toBeVisible();
  for (const q of [first, second]) {
    const read = await rpc.getQuote({ quoteNo: q.quoteNo });
    expect(read.status).toBe("sent");
  }

  // Removing one leaves a single-quote copy, which cannot lose its last item.
  await press(page, `Remove quote ${first.reference}`);
  await expect(page).toHaveURL(new RegExp(`nos=(%22)?${second.quoteNo}(%22)?$`));
  await expect
    .poll(async () => (await downloadPdf(page)).pages.join("\n"), { timeout: 30_000 })
    .not.toContain(first.reference);
  await expect(
    page.getByRole("button", { name: `Remove quote ${second.reference}` }),
  ).toBeDisabled();
});

test("with no quotes picked it says how to start", async ({ page }) => {
  await page.goto("/quotes/print");
  await expect(page.getByText(/No quotes picked/)).toBeVisible();
});
