import { expect, test } from "./fixtures.ts";
import { downloadPdf } from "./pdf-text.ts";
import { customerQuote } from "./quotes-helpers.ts";
import { choose, openDialog, press, shows } from "./screen.ts";

test("prints several of a customer's quotes on one copy and marks them sent together", async ({
  page,
  rpc,
}) => {
  const { customer, quote: first } = await customerQuote(rpc, "partition");
  const { quote: second } = await customerQuote(rpc, "partition", { customer });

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
  await shows(page, /This customer has no other quotes that can go on the document/);

  // The PDF is made again with both, each on a page of its own.
  await expect
    .poll(async () => (await downloadPdf(page)).pages, { timeout: 30_000 })
    .toEqual([expect.stringContaining(first.reference), expect.stringContaining(second.reference)]);
  expect((await downloadPdf(page)).text).toContain(customer.name);

  // Reorder: the second quote moves first.
  const earlier = page.getByRole("button", { name: `Move quote ${second.reference} earlier` });
  await earlier.click();
  await expect(page).toHaveURL(new RegExp(`nos=${second.quoteNo}(%2C|,)${first.quoteNo}$`));
  await expect(earlier).toBeDisabled();
  await expect
    .poll(async () => (await downloadPdf(page)).pages[0], { timeout: 30_000 })
    .toContain(second.reference);

  // Both drafts are marked sent in one go.
  const mark = await openDialog(page, "Mark 2 sent", "Mark 2 quotes sent");
  await choose(mark, "How", "By phone");
  await press(mark, "Mark sent");
  await shows(page, "2 quotes marked sent");
  for (const { quoteNo } of [first, second]) {
    expect(await rpc.getQuote({ quoteNo })).toMatchObject({ status: "sent" });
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
