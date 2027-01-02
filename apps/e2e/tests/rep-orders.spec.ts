import { expect, type Rpc, rpcOf, test } from "./fixtures.ts";
import { signedInAs } from "./office-helpers.ts";
import { testCode } from "./quotes-helpers.ts";
import { addCode, closeWith, orderedItem } from "./records.ts";
import { choose, fillIn, openDialog, press, rowWith, says } from "./screen.ts";

/**
 * A sales rep's own orders: an admin says which rep someone is (Setup › Users and roles ›
 * Preferences), and the order book and the Sales dashboard then open on that rep's customers'
 * orders, with where production has got to, and switch to everyone's. Made-up ZZ data only.
 */
test.use({ viewport: { width: 1440, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

/** An order for a new customer (with `repCode`, if given) due in two working days. */
async function orderDueSoon(rpc: Rpc, repCode?: string) {
  const customerPo = `ZZPO-${testCode()}`;
  const customer = { ...(repCode && { repCode }) };
  return {
    ...(await orderedItem(rpc, "ZZ Rep orders", { customer, customerPo, dueIn: 2 })),
    customerPo,
  };
}

test("a sales rep sees their own orders and where production has got to, and everyone's", async ({
  page,
  browser,
  rpc,
}) => {
  const rep = testCode();
  const repName = `ZZ Rep ${rep}`;
  await addCode(rpc, "rep", rep, repName);
  const mine = await orderDueSoon(rpc, rep);
  const other = await orderDueSoon(rpc);

  // A sales user of this test's own.
  const email = `zz-e2e-rep-${rep.toLowerCase()}@rlpackaging.ca`;
  const user = await signedInAs(browser, email, ["sales"]);
  try {
    // The admin says which rep they are.
    await page.goto("/setup/users");
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await press(page, `Preferences for ${email}`);
      await expect(dialog.getByRole("combobox", { name: "Sales rep" })).toBeVisible({
        timeout: 2000,
      });
    }).toPass({ timeout: 30_000 });
    await choose(dialog, "Sales rep", `${rep} · ${repName}`);
    await closeWith(dialog, "Save preferences");

    // The order book opens on their customers' orders, with the rep and production stage.
    await user.goto("/orders?view=week");
    await expect(user.getByRole("combobox", { name: "Whose orders" })).toHaveText("My orders");
    const row = rowWith(user, mine.customerPo);
    await expect(row).toBeVisible();
    await says(row, repName, "Waiting for production");
    await expect(rowWith(user, other.customerPo)).toHaveCount(0);

    // All reps shows the other customer's too.
    await choose(user, "Whose orders", "All reps");
    await expect(user).toHaveURL(/rep=all/);
    await user.getByRole("textbox", { name: "Search" }).fill(other.code);
    await expect(rowWith(user, other.customerPo)).toBeVisible();

    // The Sales dashboard: their orders this week, and everyone's on request.
    await user.goto("/?dashboard=sales");
    await expect(
      user.getByRole("heading", { level: 2, name: "My orders this week" }),
    ).toBeVisible();
    const listed = user.getByRole("list", { name: "Orders due this week" });
    await expect(listed.getByRole("link", { name: new RegExp(`${mine.orderNo}`) })).toContainText(
      "Waiting for production",
    );
    await expect(listed.getByRole("link", { name: new RegExp(`${other.orderNo}`) })).toHaveCount(0);
    await user
      .getByRole("radiogroup", { name: "Whose orders" })
      .getByRole("radio", { name: "Everyone" })
      .click();
    await expect(user.getByRole("heading", { level: 2, name: "Orders this week" })).toBeVisible();

    // A prospect they add is theirs, at the start of the pipeline.
    const lead = testCode();
    await user.goto("/customers");
    await expect(user.getByRole("table")).toBeVisible();
    const adding = await openDialog(user, "New customer", "New customer");
    await expect(adding.getByRole("combobox", { name: "Rep" })).toContainText(repName);
    await fillIn(adding, { Code: lead, Name: `ZZ Lead ${lead}` }, { exact: true });
    await expect(adding.getByRole("combobox", { name: "Stage" })).toHaveCount(0);
    await choose(adding, "Type", "Prospect");
    await expect(adding.getByRole("combobox", { name: "Stage" })).toHaveText("Lead");
    await press(adding, "Add customer");
    await expect(user).toHaveURL(new RegExp(`/customers/${lead}$`));
    const saved = await rpcOf(user.request).getCustomer({ code: lead });
    expect([saved.repCode, saved.pipelineStage]).toEqual([rep, "lead"]);
  } finally {
    await user.context().close();
  }
});
