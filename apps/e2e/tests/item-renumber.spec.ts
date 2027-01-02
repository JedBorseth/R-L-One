import { expect, type Rpc, test } from "./fixtures.ts";
import { newCustomer } from "./quotes-helpers.ts";

/** Five letters no customer uses yet ("ZZ" and three more), given to `customer`. */
const claimLetters = async (rpc: Rpc, customer: string) => {
  for (let i = 0; i < 50; i++) {
    const letters = `ZZ${Array.from(
      { length: 3 },
      () => "ABCDEFGHIJKLMNOPQRSTUVWY"[Math.floor(Math.random() * 24)],
    ).join("")}`;
    try {
      await rpc.updateCustomer({ code: customer, itemPrefix: letters });
      return letters;
    } catch {}
  }
  throw new Error("No free item letters found");
};

const newSpec = (rpc: Rpc, customerCode: string) =>
  rpc
    .createSpec({
      customerCode,
      description: `ZZ renumber ${customerCode}`,
      length16ths: 192,
      width16ths: 160,
      depth16ths: 128,
    })
    .then((spec) => spec.specNo);

test("renumbers an item after its customer's letters change", async ({ page, rpc }) => {
  const customer = await newCustomer(rpc);
  const before = await claimLetters(rpc, customer.code);
  const specNo = await newSpec(rpc, customer.code);
  expect(specNo).toBe(`${before}1000`);
  // The customer's letters change; the item keeps its number until it is renumbered.
  const after = await claimLetters(rpc, customer.code);

  await page.goto(`/specs/${specNo}`);
  await page.getByRole("button", { name: "Renumber" }).click();
  const dialog = page.getByRole("dialog", { name: `Renumber item ${specNo}` });
  const field = dialog.getByLabel("New item number");
  await expect(field).toHaveValue(specNo);
  await dialog.getByRole("button", { name: "Renumber item" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(`Item ${specNo} already has that number.`);
  await field.fill(`${after.toLowerCase()}1000`);
  await expect(field).toHaveValue(`${after}1000`);
  await dialog.getByLabel("Reason").fill("ZZ letters changed");
  await dialog.getByRole("button", { name: "Renumber item" }).click();
  await expect(dialog).toBeHidden();

  await expect(page).toHaveURL(new RegExp(`/specs/${after}1000$`));
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(header).toContainText(`${after}1000`);
  await expect(header).toContainText(`Was ${specNo}`);
  await page.getByRole("tab", { name: "History", exact: true }).click();
  const history = page.getByRole("list", { name: "Item history" });
  await expect(history).toContainText(`Renumbered from ${specNo} to ${after}1000`);
  await expect(history).toContainText("ZZ letters changed");

  // An old link opens the item under its number now.
  await page.goto(`/specs/${specNo}`);
  await expect(page).toHaveURL(new RegExp(`/specs/${after}1000$`));

  // The customer's next item carries on from its count, in the new letters.
  const next = await newSpec(rpc, customer.code);
  expect(next).toBe(`${after}1001`);

  // Neither the item's number nor the one it had can be taken by another.
  await page.goto(`/specs/${next}`);
  await page.getByRole("button", { name: "Renumber" }).click();
  const second = page.getByRole("dialog", { name: `Renumber item ${next}` });
  await second.getByLabel("New item number").fill(specNo);
  await second.getByRole("button", { name: "Renumber item" }).click();
  await expect(second.getByRole("alert")).toHaveText(
    `Another item has or had the number ${specNo}: pick another.`,
  );
});
