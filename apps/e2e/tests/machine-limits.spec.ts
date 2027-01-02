import { businessDaysFromToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { drawnRow } from "./long-table.ts";
import { createTestMachine } from "./print-helpers.ts";
import { testCode } from "./quotes-helpers.ts";

/**
 * A ZZ customer's order line whose works order runs one step on `machineCode`. The spec is an
 * 18 5/16 x 12 1/2 x 10 1/2 inch box, so its panels are 18 5/16" and 12 1/2".
 */
async function newJob(rpc: Rpc, machineCode: string) {
  const code = testCode(8);
  await rpc.createCustomer({ code, name: `ZZ Limits ${code}` });
  const spec = await rpc.createSpec({
    customerCode: code,
    description: "ZZ limits carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc.setSpecQtyBreaks({
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
  const created = await rpc.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(15),
  });
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  await rpc.addJobOperation({ woNo, seq: 10, machineCode });
  return woNo;
}

test("keeps a machine's panel limits, extra crew, day start and tooling", async ({ page, rpc }) => {
  const code = await createTestMachine(rpc, { description: "ZZ limits slotter" });
  await page.goto("/setup/machines");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const row = await drawnRow(page, code);
  await row.getByRole("button", { name: `Edit ${code}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Panel from").fill("3");
  await dialog.getByLabel("Panel to").fill("40 1/2");
  await dialog.getByLabel("Cut length to").fill("100");
  await dialog.getByLabel("Extra operators").fill("1");
  await dialog.getByLabel("On sheets wider than").fill("50");
  await dialog.getByLabel("Day starts").fill("06:00");
  await dialog.getByLabel("Most knives").fill("12");
  await dialog.getByLabel("Largest order quantity").fill("50000");
  await dialog.getByLabel("Slit scorer").check();
  await dialog.getByLabel("Update spec routes and open jobs").check();
  await dialog.getByRole("button", { name: "Save machine" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`${code}'s standards carried over`)).toBeVisible();

  await row.getByRole("button", { name: `Edit ${code}` }).click();
  await expect(dialog.getByLabel("Panel to")).toHaveValue("40.5");
  await expect(dialog.getByLabel("Cut length to")).toHaveValue("100");
  await expect(dialog.getByLabel("Extra operators")).toHaveValue("1");
  await expect(dialog.getByLabel("On sheets wider than")).toHaveValue("50");
  await expect(dialog.getByLabel("Day starts")).toHaveValue("06:00");
  await expect(dialog.getByLabel("Most knives")).toHaveValue("12");
  await expect(dialog.getByLabel("Largest order quantity")).toHaveValue("50000");
  await expect(dialog.getByLabel("Slit scorer")).toBeChecked();
});

test("checks a machine's limits when a step moves and offers one the job fits", async ({
  page,
  rpc,
}) => {
  const press = await createTestMachine(rpc, {
    description: "ZZ limits press",
    isPlanningResource: true,
  });
  // Takes panels up to 10": the job's 18 5/16" panels are too big.
  const small = await createTestMachine(rpc, {
    description: "ZZ small slotter",
    planningResourceCode: press,
    maxPanel16ths: 10 * 16,
  });
  const roomy = await createTestMachine(rpc, {
    description: "ZZ roomy slotter",
    planningResourceCode: press,
  });
  const woNo = await newJob(rpc, press);

  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("table", { name: "Job status" });
  await route.getByRole("button", { name: `Change step 10 (${press})` }).click();
  await page.getByRole("menuitem", { name: "Change machine" }).click();
  const move = page.getByRole("dialog");
  await move.getByRole("combobox", { name: "New machine" }).click();
  await page.getByRole("option", { name: new RegExp(`^${small} · `) }).click();
  const check = move.getByRole("alert").filter({ hasText: "Outside machine tolerances" });
  await expect(check).toContainText(`Its panels are larger than 10" for ${small}.`);
  await check.getByRole("button", { name: `Use ${roomy}` }).click();
  await expect(move.getByRole("combobox", { name: "New machine" })).toContainText(roomy);
  await expect(check).toHaveCount(0);
  await move.getByRole("button", { name: "Change machine" }).click();
  await expect(move).toBeHidden();
  await expect(route.getByText("ZZ roomy slotter")).toBeVisible();
});

test("re-plans a job's dates and cancels it from the job screen", async ({ page, rpc }) => {
  const press = await createTestMachine(rpc, { description: "ZZ replan press" });
  const woNo = await newJob(rpc, press);

  await page.goto(`/production/${woNo}`);
  await expect(page.getByText("No date yet")).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Re-plan dates" }).click();
  const dialog = page.getByRole("dialog");
  // Back from the due date is offered first, and says where the step would go.
  await expect(dialog.getByRole("radio", { name: /^Back from the due date/ })).toBeChecked();
  await expect(dialog.getByRole("status", { name: "What moves" })).toContainText(
    /Step \d+ \(\w+\) no day → \d\d\/\d\d\/\d\d/,
  );
  await dialog.getByRole("radio", { name: /^Forward from a start day/ }).click();
  await dialog.getByLabel("Start on").fill(businessDaysFromToday(5));
  await dialog.getByRole("button", { name: "Re-plan" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Job ${woNo} re-planned`)).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: /^Planned date for step \d+ \(\w+\): \d\d\/\d\d\/\d\d$/ })
      .first(),
  ).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel job" }).click();
  const confirm = page.getByRole("dialog", { name: `Cancel job ${woNo}?` });
  await confirm.getByRole("button", { name: "Cancel job" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(`Job ${woNo} cancelled`)).toBeVisible();
  // Nothing left to edit, re-plan, reconcile or cancel.
  await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
});
