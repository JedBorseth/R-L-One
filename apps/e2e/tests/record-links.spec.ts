import type { Page } from "@playwright/test";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { expect, type Rpc, test } from "./fixtures.ts";
import { sheetOf } from "./office-helpers.ts";
import { newJob } from "./print-helpers.ts";
import { millGrade } from "./records.ts";
import { linksTo, pickAction, rowWith } from "./screen.ts";
import { shippedJob } from "./shipping-helpers.ts";
import { tripWith } from "./transport-helpers.ts";

test.describe.configure({ timeout: 120_000 });

/**
 * Links between stages: from each record a click (or Ctrl-click, since each is a real link)
 * goes to the record before or after it: quote, item, order, job, board PO, BOL, trip and
 * invoice. ZZ data only.
 */

/**
 * A ZZ job with board bought for it on a PO, 400 of its 1,000 shipped on a BOL that is a stop
 * on a trip of our truck today.
 */
async function jobOnItsWay(rpc: Rpc, truckCode: string) {
  const today = businessToday();
  const job = await shippedJob(rpc, 400, {
    stock: 400,
    despatchDate: today,
    deliveryMethod: "own_truck",
  });
  const { mill, materialId } = await millGrade(rpc);
  const sheet = await sheetOf(rpc, materialId);
  const po = await rpc.createPurchaseOrder({
    type: "board",
    supplierCode: mill,
    lines: [
      {
        partId: sheet.id,
        quantity: 500,
        price: 100,
        priceBasis: "per_msf",
        worksOrderNo: job.woNo,
        dueOn: businessDaysFromToday(3),
      },
    ],
  });
  const tripNo = await tripWith(rpc, today, truckCode, job);
  return { ...job, poNo: po.poNo, tripNo, today };
}

const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

/** A real link, which a Ctrl-click can open in a new tab. */
const goesTo = (page: Page, name: string, href: string | RegExp) =>
  linksTo(page, name, href, { exact: true });

test("links a job to its item, customer, board PO and BOLs, and the order to its BOLs, invoices and trip", async ({
  page,
  rpc,
  newTruck,
}) => {
  const job = await jobOnItsWay(rpc, (await newTruck()).truckCode);

  // The job: customer and item in its header, Open item, its board PO and the BOL it shipped on.
  await page.goto(`/production/${job.woNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`Job ${job.woNo}`) })).toBeVisible();
  await goesTo(page, `ZZ Print ${job.code}`, `/customers/${job.code}`);
  await expect(link(page, job.specNo).first()).toHaveAttribute(
    "href",
    new RegExp(`/specs/${job.specNo}`),
  );
  await goesTo(page, `Board PO ${job.poNo}`, `/purchasing/${job.poNo}`);
  await goesTo(page, `BOL ${job.despatchNo}`, `/despatches/${job.despatchNo}`);
  // Open item goes to the item, whose Jobs tab lists the job.
  await pickAction(page, "More actions", "Open item");
  await expect(page).toHaveURL(new RegExp(`/specs/${job.specNo}\\?v=1$`));
  await page.getByRole("tab", { name: /^Jobs/ }).click({ timeout: 30_000 });
  await linksTo(page.getByTestId("spec-jobs"), `Job ${job.woNo}`, `/production/${job.woNo}`);

  // The order: its BOL, invoice and trip are links; "All" opens the lists filtered to it.
  await page.goto(`/orders/${job.orderNo}`);
  await goesTo(page, `BOL ${job.despatchNo}`, `/despatches/${job.despatchNo}`);
  await expect(link(page, `RT-${job.tripNo}`).first()).toHaveAttribute(
    "href",
    `/trips?date=${job.today}&trip=${job.tripNo}`,
  );
  await expect(link(page, String(job.invoiceNo)).first()).toHaveAttribute(
    "href",
    `/invoices/${job.invoiceNo}`,
  );
  await goesTo(page, `PO ${job.poNo}`, `/purchasing/${job.poNo}`);
  await goesTo(page, "All shipments", `/despatches?order=${job.orderNo}`);
  await link(page, "All invoices").click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?order=${job.orderNo}$`));
  await expect(page.getByRole("heading", { name: `Order ${job.orderNo}` })).toBeVisible();
  await expect(rowWith(page, String(job.invoiceNo))).toBeVisible();

  // The BOL: its trip, job and item (the item page, not the stock page).
  await page.goto(`/despatches/${job.despatchNo}`);
  await goesTo(page, String(job.woNo), `/production/${job.woNo}`);
  await goesTo(page, job.specNo, new RegExp(`/specs/${job.specNo}`));
  await link(page, `RT-${job.tripNo}`).click();
  await expect(page).toHaveURL(new RegExp(`/trips\\?date=${job.today}&trip=${job.tripNo}$`));
  const trip = page.getByRole("article", { name: `RT-${job.tripNo}` });
  await expect(trip).toHaveAttribute("aria-current", "true");
  await linksTo(trip, `ZZ Print ${job.code}`, `/customers/${job.code}`);

  // The invoice's item goes to the item page too.
  await page.goto(`/invoices/${job.invoiceNo}`);
  await goesTo(page, job.specNo, new RegExp(`/specs/${job.specNo}`));

  // The PO names the order and customer its board is for.
  // Wide enough for every column of the PO's lines: a narrower screen leaves some out.
  await page.setViewportSize({ width: 2200, height: 900 });
  await page.goto(`/purchasing/${job.poNo}`);
  await goesTo(page, `${job.orderNo}/1`, `/orders/${job.orderNo}`);
  await goesTo(page, `ZZ Print ${job.code}`, `/customers/${job.code}`);

  // The customer's orders are real links.
  await page.goto(`/customers/${job.code}?tab=orders`);
  await goesTo(page, String(job.orderNo), `/orders/${job.orderNo}`);
});

test("the delivery schedule links each line's job, item and customer", async ({ page, rpc }) => {
  const job = await newJob(rpc);
  const due = businessDaysFromToday(10);
  await page.goto(`/trips/schedule?from=${due}&to=${due}`);
  const row = rowWith(page, `${job.orderNo}/1`);
  await expect(row).toBeVisible();
  await linksTo(row, String(job.woNo), `/production/${job.woNo}`, { exact: true });
  await linksTo(row, job.specNo, new RegExp(`/specs/${job.specNo}`), { exact: true });
  await linksTo(row, `ZZ Print ${job.code}`, `/customers/${job.code}`);
});
