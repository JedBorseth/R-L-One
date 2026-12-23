import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday, businessToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });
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
async function shippedJob(request: APIRequestContext) {
  const job = await newJob(request);
  // Its first step planned, so the route links that day's week on the planning board.
  const { operations } = await rpc<{ operations: ReadonlyArray<{ id: number }> }>(
    request,
    "getWorksOrder",
    { woNo: job.woNo },
  );
  const [first] = operations;
  if (!first) throw new Error("the job has no steps");
  await rpc(request, "planOperation", {
    operationId: first.id,
    plannedOn: businessDaysFromToday(2),
    pushLater: false,
  });
  const mill = testCode();
  await rpc(request, "createSupplier", { code: mill, name: `ZZ Mill ${mill}` });
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ ${testCode()} C`,
    description: "ZZ e2e board",
  });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: grade.id,
    supplierCode: mill,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const po = await rpc<{ poNo: number }>(request, "createPurchaseOrder", {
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

  await rpc(request, "bookToStock", {
    woNo: job.woNo,
    quantity: 400,
    pallets: [{ quantity: 400 }],
  });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: job.code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const today = businessToday();
  const despatch = await rpc<{ despatchNo: number; invoiceNo: number }>(request, "createDespatch", {
    customerCode: job.code,
    despatchDate: today,
    deliveryMethod: "own_truck",
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const truckCode = testCode().slice(0, 8);
  await rpc(request, "saveTruck", {
    code: truckCode,
    name: `ZZ Truck ${truckCode}`,
    floorSpots: 10,
    maxWeightLb: 5000,
  });
  const trip = await rpc<{ tripNo: number }>(request, "createTrip", {
    tripDate: today,
    truckCode,
    despatchNos: [despatch.despatchNo],
  });
  return { ...job, poNo: po.poNo, ...despatch, tripNo: trip.tripNo, today };
}

/** The link named `name`, as a real link (an `href` Ctrl-click can open in a new tab). */
const link = (page: Page, name: string | RegExp) =>
  page.getByRole("link", { name, exact: typeof name === "string" });

test("links a job to its item, customer, board PO and BOLs, and the order to its BOLs, invoices and trip", async ({
  page,
  request,
}) => {
  const job = await shippedJob(request);

  // The job: customer and item in its header, Open item, its board PO and the BOL it shipped on.
  await page.goto(`/production/${job.woNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`Job ${job.woNo}`) })).toBeVisible();
  await expect(link(page, `ZZ Print ${job.code}`)).toHaveAttribute(
    "href",
    `/customers/${job.code}`,
  );
  await expect(link(page, job.specNo).first()).toHaveAttribute(
    "href",
    new RegExp(`/specs/${job.specNo}`),
  );
  await expect(link(page, `Board PO ${job.poNo}`)).toHaveAttribute(
    "href",
    `/purchasing/${job.poNo}`,
  );
  await expect(link(page, `BOL ${job.despatchNo}`)).toHaveAttribute(
    "href",
    `/despatches/${job.despatchNo}`,
  );
  // The planned date opens its calendar, whose Open in Planning goes to that day's week.
  await page
    .getByRole("button", { name: /^Planned date for step / })
    .first()
    .click();
  await expect(
    page.getByRole("dialog").getByRole("link", { name: "Open in Planning" }),
  ).toHaveAttribute("href", /\/planning\?.*week=/);
  await page.keyboard.press("Escape");

  // Open item goes to the item, which lists the job.
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Open item" }).click();
  await expect(page).toHaveURL(new RegExp(`/specs/${job.specNo}\\?v=1$`));
  await expect(page.getByTestId("spec-jobs")).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByTestId("spec-jobs").getByRole("link", { name: `Job ${job.woNo}` }),
  ).toHaveAttribute("href", `/production/${job.woNo}`);

  // The order: its BOL, invoice and trip are links; "All" opens the lists filtered to it.
  await page.goto(`/orders/${job.orderNo}`);
  await expect(link(page, `BOL ${job.despatchNo}`)).toHaveAttribute(
    "href",
    `/despatches/${job.despatchNo}`,
  );
  await expect(link(page, `RT-${job.tripNo}`).first()).toHaveAttribute(
    "href",
    `/trips?date=${job.today}&trip=${job.tripNo}`,
  );
  await expect(link(page, String(job.invoiceNo)).first()).toHaveAttribute(
    "href",
    `/invoices/${job.invoiceNo}`,
  );
  await expect(link(page, `PO ${job.poNo}`)).toHaveAttribute("href", `/purchasing/${job.poNo}`);
  await expect(link(page, "All shipments")).toHaveAttribute(
    "href",
    `/despatches?order=${job.orderNo}`,
  );
  await link(page, "All invoices").click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?order=${job.orderNo}$`));
  await expect(page.getByRole("heading", { name: `Order ${job.orderNo}` })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: String(job.invoiceNo) })).toBeVisible({
    timeout: 30_000,
  });

  // The BOL: its trip, job and item (the item page, not the stock page).
  await page.goto(`/despatches/${job.despatchNo}`);
  await expect(link(page, String(job.woNo))).toHaveAttribute("href", `/production/${job.woNo}`);
  await expect(link(page, job.specNo)).toHaveAttribute("href", new RegExp(`/specs/${job.specNo}`));
  await link(page, `RT-${job.tripNo}`).click();
  await expect(page).toHaveURL(new RegExp(`/trips\\?date=${job.today}&trip=${job.tripNo}$`));
  const trip = page.getByRole("article", { name: `RT-${job.tripNo}` });
  await expect(trip).toHaveAttribute("aria-current", "true");
  await expect(trip.getByRole("link", { name: `ZZ Print ${job.code}` })).toHaveAttribute(
    "href",
    `/customers/${job.code}`,
  );

  // The invoice's item goes to the item page too.
  await page.goto(`/invoices/${job.invoiceNo}`);
  await expect(link(page, job.specNo)).toHaveAttribute("href", new RegExp(`/specs/${job.specNo}`));

  // The PO names the order and customer its board is for.
  await page.goto(`/purchasing/${job.poNo}`);
  await expect(link(page, `order ${job.orderNo}/1`)).toHaveAttribute(
    "href",
    `/orders/${job.orderNo}`,
  );
  await expect(link(page, `ZZ Print ${job.code}`)).toHaveAttribute(
    "href",
    `/customers/${job.code}`,
  );

  // The customer's orders are real links.
  await page.goto(`/customers/${job.code}?tab=orders`);
  await expect(link(page, String(job.orderNo))).toHaveAttribute("href", `/orders/${job.orderNo}`);
});

test("the delivery schedule links each line's job, item and customer", async ({
  page,
  request,
}) => {
  const job = await newJob(request);
  const due = businessDaysFromToday(10);
  await page.goto(`/trips/schedule?from=${due}&to=${due}`);
  const row = page.getByRole("row").filter({ hasText: `${job.orderNo}/1` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("link", { name: String(job.woNo), exact: true })).toHaveAttribute(
    "href",
    `/production/${job.woNo}`,
  );
  await expect(row.getByRole("link", { name: job.specNo, exact: true })).toHaveAttribute(
    "href",
    new RegExp(`/specs/${job.specNo}`),
  );
  await expect(row.getByRole("link", { name: `ZZ Print ${job.code}` })).toHaveAttribute(
    "href",
    `/customers/${job.code}`,
  );
});
