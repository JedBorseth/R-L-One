import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob, rpc } from "./print-helpers.ts";

test.use({ storageState: STAFF_STATE });

test("prints a BOL with both addresses, the pallets and signatures", async ({ page, request }) => {
  // A made-up ZZ customer's job, booked to stock on two pallets and shipped to a site.
  const { code, woNo } = await newJob(request);
  await rpc(request, "updateCustomer", {
    code,
    addressLines: ["1 ZZ Mill Road"],
    city: "Testville",
    region: "BC",
    postcode: "V0V 0V0",
    deliveryInstructions: "ZZ dock 4, mornings only",
  });
  const site = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ Site",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
    region: "AB",
    postcode: "T0T 0T0",
    phone: "555-0142",
    contactName: "ZZ Dana Dock",
    contactEmail: "dana@zz-test.example",
  });
  await rpc(request, "bookToStock", {
    woNo,
    quantity: 400,
    pallets: [{ quantity: 250 }, { quantity: 150 }],
  });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const despatch = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    deliveryAddressId: site.id,
    haulier: "ZZ Haulage",
    narrative: "ZZ gate 2",
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 400 }],
  });
  const no = despatch.despatchNo;

  await page.goto(`/despatches/${no}`);
  await page.getByRole("link", { name: "Print BOL" }).click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${no}/print$`));

  // The BOL is a PDF (components/despatch/pdf/): what it says is what the customer gets.
  const { fileName, text, pages } = await downloadPdf(page);
  expect(fileName).toMatch(new RegExp(`BOL ${no} - \\d{4}-\\d{2}-\\d{2}\\.pdf$`));
  expect(pages).toHaveLength(1);
  expect(text).toContain("Bill of lading · packing slip");
  expect(text).toContain(`BOL no. ${no}`);
  // Sold to the account address, shipped to the site.
  const soldTo = between(text, "SOLD TO", "SHIP TO");
  expect(soldTo).toContain("1 ZZ Mill Road");
  expect(soldTo).toContain("Testville BC");
  const shipTo = between(text, "SHIP TO", "Delivery");
  expect(shipTo).toContain("9 ZZ Yard");
  expect(shipTo).toContain("Othertown AB");
  // Who to ask for at the site, and its phone; never their email.
  expect(shipTo).toContain("Contact: ZZ Dana Dock");
  expect(shipTo).toContain("Tel. 555-0142");
  expect(text).not.toContain("dana@zz-test.example");
  expect(text).toContain("ZZ dock 4, mornings only");
  expect(text).toContain("ZZ gate 2");
  expect(text).toContain("ZZ Haulage");
  // One line on the job (works order) it was made on: 1,000 ordered, 400 shipped as a part
  // delivery on two pallets.
  expect(text).toContain("JOB #");
  const row = between(text, `PO-${code}`, "Total");
  expect(row).toContain(String(woNo));
  expect(row.trim()).toMatch(/ 1,000 400 Part 600 to follow 2$/);
  expect(text).toContain("RECEIVED BY");
  expect(text).toContain("CARRIER");
  // A despatch note carries no prices.
  expect(text).not.toContain("$");

  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled({
    timeout: 30_000,
  });
});

test("a cancelled despatch has no note to print", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 100 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
  });
  await rpc(request, "cancelDespatch", { despatchNo, reason: "ZZ test" });
  await page.goto(`/despatches/${despatchNo}/print`);
  await expect(page.getByText(/is cancelled: nothing was shipped on it/)).toBeVisible();
});

test("prints a blind BOL without RL Packaging's details, and keeps it blind", async ({
  page,
  request,
}) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "updateCustomer", {
    code,
    addressLines: ["1 ZZ Mill Road"],
    city: "Testville",
    region: "BC",
    postcode: "V0V 0V0",
  });
  const site = await rpc<{ id: number }>(request, "createDeliveryAddress", {
    customerCode: code,
    name: "ZZ End Customer",
    addressLines: ["9 ZZ Yard"],
    city: "Othertown",
    region: "AB",
    postcode: "T0T 0T0",
    contactName: "ZZ Dana Dock",
    contactEmail: "dana@zz-test.example",
  });
  // The customer's own people stay off it.
  await rpc(request, "createContact", {
    customerCode: code,
    forename: "ZZ Bea",
    surname: "Buyerson",
    jobTitle: "Buyer",
  });
  await rpc(request, "bookToStock", { woNo, quantity: 300 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number; orderNo: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo: no } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    deliveryAddressId: site.id,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 300 }],
  });

  await page.goto(`/despatches/${no}/print`);
  const blind = page.getByRole("checkbox", { name: "Blind (no RL Packaging)" });
  const before = await downloadPdf(page);
  expect(before.fileName).toContain(`BOL ${no} - `);
  expect(before.text).toContain("Bill of lading · packing slip");

  await blind.click();
  await expect(blind).toBeChecked();
  const { fileName, text } = await downloadPdf(page);
  expect(fileName).toMatch(new RegExp(`Packing slip ${no} - \\d{4}-\\d{2}-\\d{2}\\.pdf$`));
  expect(text).toContain("PACKING SLIP");
  // No RL Packaging name, account address or RL's own numbers.
  expect(text).not.toMatch(/R\s*&?\s*L\s*Packaging|rlpackaging/i);
  expect(text).not.toContain("1 ZZ Mill Road");
  expect(text).not.toContain("ZZ Print");
  expect(text).not.toContain("Account");
  expect(text).not.toContain(`${line.orderNo}/`);
  expect(text).not.toContain("JOB #");
  // The goods, the customer's PO, where they go and the signatures stay.
  expect(text).toContain("9 ZZ Yard");
  expect(text).toContain("Contact: ZZ Dana Dock");
  expect(text).not.toContain("Buyerson");
  expect(text).not.toContain("dana@zz-test.example");
  expect(between(text, `PO-${code}`, "Total")).toContain("300");
  expect(text).toContain("RECEIVED BY");

  // Saved on the despatch: a reprint later is blind too.
  await page.reload();
  await expect(blind).toBeChecked();
  expect((await downloadPdf(page)).text).toContain("PACKING SLIP");
  await page.goto(`/despatches/${no}`);
  await expect(page.getByText("Blind (no RL Packaging details)")).toBeVisible();
});

test("never prints blind to the customer's own address", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await rpc(request, "bookToStock", { woNo, quantity: 100 });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const { despatchNo: no } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 100 }],
  });

  await page.goto(`/despatches/${no}/print`);
  expect((await downloadPdf(page)).text).toContain(`BOL no. ${no}`);
  // A blind note names only the consignee; this one went to the account address.
  await expect(page.getByRole("checkbox", { name: "Blind (no RL Packaging)" })).toBeDisabled();
  await expect(page.getByText("Only to a named delivery address.")).toBeVisible();
});
