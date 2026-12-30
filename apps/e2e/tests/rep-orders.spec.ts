import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE, signIn } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * A sales rep's own orders: an admin says which rep someone is (Setup › Users and roles ›
 * Preferences), and the order book and the Sales dashboard then open on that rep's customers'
 * orders, with where production has got to, and switch to everyone's. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1440, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

/** An order for a new customer (with `repCode`, if given) due in two working days. */
async function orderDueSoon(request: APIRequestContext, repCode?: string) {
  const code = testCode();
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Rep orders ${code}`,
    ...(repCode ? { repCode } : {}),
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ rep carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(2),
    customerPo: `ZZPO-${code}`,
  });
  return { code, orderNo: created.order.orderNo };
}

test("a sales rep sees their own orders and where production has got to, and everyone's", async ({
  page,
  browser,
}) => {
  const rep = testCode();
  const repName = `ZZ Rep ${rep}`;
  await rpc(page.request, "upsertReferenceCode", { kind: "rep", code: rep, description: repName });
  const mine = await orderDueSoon(page.request, rep);
  const other = await orderDueSoon(page.request);

  // A sales user of this test's own.
  const email = `zz-e2e-rep-${rep.toLowerCase()}@rlpackaging.ca`;
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const user = await context.newPage();
  try {
    await signIn(user.request, email, ["sales"]);

    // The admin says which rep they are.
    await page.goto("/setup/users");
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      await page.getByRole("button", { name: `Preferences for ${email}` }).click();
      await expect(dialog.getByRole("combobox", { name: "Sales rep" })).toBeVisible({
        timeout: 2000,
      });
    }).toPass({ timeout: 30_000 });
    await dialog.getByRole("combobox", { name: "Sales rep" }).click();
    await page.getByRole("option", { name: `${rep} · ${repName}` }).click();
    await dialog.getByRole("button", { name: "Save preferences" }).click();
    await expect(dialog).toBeHidden();

    // The order book opens on their customers' orders, with the rep and production stage.
    await user.goto("/orders?view=week");
    await expect(user.getByRole("combobox", { name: "Whose orders" })).toHaveText("My orders", {
      timeout: 30_000,
    });
    const row = user.getByRole("row").filter({ hasText: `ZZPO-${mine.code}` });
    await expect(row).toBeVisible();
    await expect(row).toContainText(repName);
    await expect(row).toContainText("Waiting for production");
    await expect(user.getByRole("row").filter({ hasText: `ZZPO-${other.code}` })).toHaveCount(0);

    // All reps shows the other customer's too.
    await user.getByRole("combobox", { name: "Whose orders" }).click();
    await user.getByRole("option", { name: "All reps" }).click();
    await expect(user).toHaveURL(/rep=all/);
    await user.getByRole("textbox", { name: "Search" }).fill(other.code);
    await expect(user.getByRole("row").filter({ hasText: `ZZPO-${other.code}` })).toBeVisible();

    // The Sales dashboard: their orders this week, and everyone's on request.
    await user.goto("/?dashboard=sales");
    await expect(user.getByRole("heading", { level: 2, name: "My orders this week" })).toBeVisible({
      timeout: 30_000,
    });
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
    await expect(user.getByRole("table")).toBeVisible({ timeout: 30_000 });
    await user.getByRole("button", { name: "New customer" }).click();
    const adding = user.getByRole("dialog", { name: "New customer" });
    await expect(adding.getByRole("combobox", { name: "Rep" })).toContainText(repName);
    await adding.getByLabel("Code", { exact: true }).fill(lead);
    await adding.getByLabel("Name", { exact: true }).fill(`ZZ Lead ${lead}`);
    await expect(adding.getByRole("combobox", { name: "Stage" })).toHaveCount(0);
    await adding.getByRole("combobox", { name: "Type" }).click();
    await user.getByRole("option", { name: "Prospect" }).click();
    await expect(adding.getByRole("combobox", { name: "Stage" })).toHaveText("Lead");
    await adding.getByRole("button", { name: "Add customer" }).click();
    await expect(user).toHaveURL(new RegExp(`/customers/${lead}$`));
    const saved = await rpc<{ repCode: string | null; pipelineStage: string | null }>(
      user.request,
      "getCustomer",
      { code: lead },
    );
    expect([saved.repCode, saved.pipelineStage]).toEqual([rep, "lead"]);
  } finally {
    await context.close();
  }
});
