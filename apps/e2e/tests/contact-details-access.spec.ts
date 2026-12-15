import { type Browser, expect, test } from "@playwright/test";
import { pageAs, type Role, STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { rpc, testCode } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

interface Created {
  readonly order: { readonly orderNo: number };
}

/**
 * An admin's ZZ customer with an address, phone and terms, and an order whose instructions
 * name a phone number.
 */
async function newOrder(request: Parameters<typeof rpc>[0]) {
  const code = testCode();
  await rpc(request, "createCustomer", {
    code,
    name: `ZZ Contacts ${code}`,
    addressLines: ["7 ZZ Private Way"],
    city: "Zedton",
    region: "BC",
    postcode: "V0V 0V0",
    phone: "604-555-0177",
    paymentTerms: "ZZ net 45",
  });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ contacts carton",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, priceEach: 1 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<Created>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 500,
    price: 1,
    dueOn: businessDaysFromToday(15),
  });
  const { orderNo } = created.order;
  await rpc(request, "updateSalesOrder", {
    orderNo,
    specialInstructions: "Band each skid. Call 604-555-0188 before loading.",
  });
  return { code, orderNo };
}

async function acknowledgementAs(browser: Browser, roles: ReadonlyArray<Role>, orderNo: number) {
  const page = await pageAs(browser, roles);
  await page.goto(`/orders/${orderNo}/acknowledgement`);
  const doc = page.getByRole("article", { name: `Order acknowledgement ${orderNo}` });
  await expect(doc).toContainText("ZZ contacts carton");
  return { page, doc };
}

test("the shop floor sees a customer's name but not its address, phone or terms", async ({
  browser,
  request,
}) => {
  const { code, orderNo } = await newOrder(request);

  const floor = await acknowledgementAs(browser, ["shopfloor"], orderNo);
  try {
    await expect(floor.doc).toContainText(`ZZ Contacts ${code}`);
    await expect(floor.doc).not.toContainText("7 ZZ Private Way");
    await expect(floor.doc).not.toContainText("Zedton");
    await expect(floor.doc).not.toContainText("604-555-0177");
    await expect(floor.doc).not.toContainText("ZZ net 45");
    // The instructions stay, without the phone number in them.
    await expect(floor.doc).toContainText("Band each skid. Call [contact hidden] before loading.");
    await expect(floor.doc).not.toContainText("604-555-0188");
  } finally {
    await floor.page.context().close();
  }

  // Read-only staff still see them.
  const office = await acknowledgementAs(browser, ["readonly"], orderNo);
  try {
    await expect(office.doc).toContainText("7 ZZ Private Way");
    await expect(office.doc).toContainText("604-555-0177");
    await expect(office.doc).toContainText("ZZ net 45");
    await expect(office.doc).toContainText("604-555-0188");
  } finally {
    await office.page.context().close();
  }
});
