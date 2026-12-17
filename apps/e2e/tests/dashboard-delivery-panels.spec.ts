import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { type Role, STAFF_STATE, signIn } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./quotes-helpers.ts";

/**
 * The dashboard's Orders by stage and Supplier on-time panels, and a supplier's own on-time
 * figures. Made-up ZZ data only.
 */
test.use({ storageState: STAFF_STATE, viewport: { width: 1600, height: 1000 } });

// A cold dev server compiles the dashboard on its first visit.
const FIRST_LOAD = 30_000;
test.describe.configure({ timeout: 60_000 });

/** Someone of this test's own, so arranging their dashboard affects no other test. */
async function someone(browser: Browser, name: string, role: Role, dashboard: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page.request, `zz-e2e-panels-${name}@rlpackaging.ca`, [role]);
  // A retry starts from the default.
  await rpc(page.request, "setMyDashboard", { dashboard, panels: null });
  return page;
}

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

async function customize(page: Page, dashboard: string) {
  const dialog = page.getByRole("dialog", { name: `Customize your ${dashboard} dashboard` });
  await expect(async () => {
    await page.getByRole("button", { name: "Customize" }).click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  return dialog;
}

/** A supplier with a line received on time, one received 3 days late and one overdue. */
async function supplierWithDeliveries(request: APIRequestContext) {
  const code = testCode(10);
  const name = `ZZ Late Mill ${code}`;
  await rpc(request, "createSupplier", { code, name });
  const line = async (dueOn: string, receive: boolean) => {
    const po = await rpc<{ poNo: number; lines: ReadonlyArray<{ id: number }> }>(
      request,
      "createPurchaseOrder",
      {
        type: "sundry",
        category: "sundries",
        supplierCode: code,
        lines: [{ description: "ZZ tape", quantity: 10, price: 1, dueOn }],
      },
    );
    if (!receive) return;
    await rpc(request, "receiveGoods", {
      poNo: po.poNo,
      lines: [{ poLineId: po.lines[0]?.id, quantity: 10 }],
    });
  };
  await line(businessDaysFromToday(0), true);
  await line(businessDaysFromToday(-3), true);
  await line(businessDaysFromToday(-5), false);
  return { code, name };
}

test("a manager sees both panels on the overview and can turn them off", async ({ browser }) => {
  const page = await someone(browser, "overview", "manager", "overview");
  try {
    await page.goto("/");
    for (const panel of ["Orders by stage", "Supplier on-time"]) {
      await expect(heading(page, panel)).toBeVisible({ timeout: FIRST_LOAD });
    }

    let dialog = await customize(page, "Overview");
    await dialog.getByRole("checkbox", { name: /^Orders by stage/ }).click();
    await dialog.getByRole("checkbox", { name: /^Supplier on-time/ }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(heading(page, "Late")).toBeVisible({ timeout: FIRST_LOAD });
    for (const panel of ["Orders by stage", "Supplier on-time"]) {
      await expect(heading(page, panel)).toHaveCount(0);
    }

    dialog = await customize(page, "Overview");
    await dialog.getByRole("button", { name: "Reset to the Overview default" }).click();
    for (const panel of ["Orders by stage", "Supplier on-time"]) {
      await expect(heading(page, panel)).toBeVisible();
    }
  } finally {
    await page.context().close();
  }
});

test("Orders by stage writes out every stage and opens the list behind it", async ({
  browser,
  request,
}) => {
  // An open order with nothing in stock or started.
  const customer = testCode();
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Stages ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: "ZZ stages carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 100,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });

  const page = await someone(browser, "production", "production", "production");
  try {
    await page.goto("/");
    const stages = page.getByRole("list", { name: "Orders by stage" });
    await expect(stages.getByRole("listitem")).toHaveText(
      [
        /^Waiting for materials.*\d%$/,
        /^Waiting for production.*\d%$/,
        /^In production.*\d%$/,
        /^Ready to ship.*\d%$/,
        /^Part shipped.*\d%$/,
      ],
      { timeout: FIRST_LOAD },
    );
    await expect(page.getByRole("img", { name: "Open orders by stage" })).toBeVisible();
    // Board to order shows costs, which production don't see; nothing lists part shipments.
    for (const stage of [/^Waiting for materials/, /^Part shipped/]) {
      await expect(stages.getByRole("link", { name: stage })).toHaveCount(0);
    }
    await expect(stages.getByRole("link", { name: /^Ready to ship: / })).toBeVisible();
    await stages.getByRole("link", { name: /^Waiting for production: [1-9]/ }).click();
    await expect(page).toHaveURL(/\/production\?list=open$/);
  } finally {
    await page.context().close();
  }
});

test("Supplier on-time ranks suppliers and leads to the supplier's own figures", async ({
  browser,
  request,
}) => {
  const supplier = await supplierWithDeliveries(request);
  const page = await someone(browser, "purchasing", "purchasing", "purchasing");
  try {
    await page.goto("/");
    const suppliers = page.getByRole("table", { name: "Suppliers, worst on time first" });
    await expect(suppliers).toBeVisible({ timeout: FIRST_LOAD });
    const showAll = page.getByRole("button", { name: /^Show all \d+ suppliers$/ });
    const row = suppliers.getByRole("row").filter({ hasText: supplier.name });
    // With more than a few suppliers, only the worst show until asked.
    const findRow = () =>
      expect(async () => {
        if (await showAll.isVisible()) await showAll.click();
        await expect(row).toBeVisible({ timeout: 1000 });
      }).toPass();
    await findRow();
    // Two lines in; one of three on time; 3 and 5 days late; received the day they were ordered.
    await expect(row.getByRole("cell").nth(1)).toHaveText("2");
    await expect(row.getByRole("cell").nth(2)).toHaveText("33.3%");
    await expect(row.getByRole("cell").nth(3)).toHaveText("4");
    await expect(row.getByRole("cell").nth(4)).toHaveText("0");

    await row.getByRole("link", { name: "1 overdue" }).click();
    await expect(page).toHaveURL(new RegExp(`/po-lines\\?.*supplier=${supplier.code}`));
    await page.goBack();
    await findRow();
    await row.getByRole("link", { name: supplier.name }).click();

    await expect(page).toHaveURL(new RegExp(`/suppliers/${supplier.code}$`));
    await expect(heading(page, "On-time deliveries")).toBeVisible({ timeout: FIRST_LOAD });
    await expect(page.getByText(/^1 of 3 lines\. This month /)).toBeVisible();
    await expect(page.getByText("1 overdue, not all in")).toBeVisible();
  } finally {
    await page.context().close();
  }
});
