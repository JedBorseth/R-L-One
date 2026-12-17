import { expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { newJob, printCount, rpc, stubPrint } from "./print-helpers.ts";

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

  await stubPrint(page);
  await page.goto(`/despatches/${no}`);
  await page.getByRole("link", { name: "Print BOL" }).click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${no}/print$`));

  const note = page.getByRole("article", { name: `BOL ${no}` });
  await expect(note.getByRole("img", { name: `Barcode ${no}` })).toBeVisible();
  // Sold to the account address, shipped to the site.
  await expect(note).toContainText("1 ZZ Mill Road");
  await expect(note).toContainText("Testville BC");
  await expect(note).toContainText("9 ZZ Yard");
  await expect(note).toContainText("Othertown AB");
  // Who to ask for at the site, and its phone; never their email.
  await expect(note).toContainText("Contact: ZZ Dana Dock");
  await expect(note).toContainText("Tel. 555-0142");
  await expect(note).not.toContainText("dana@zz-test.example");
  await expect(note).toContainText("ZZ dock 4, mornings only");
  await expect(note).toContainText("ZZ gate 2");
  await expect(note).toContainText("ZZ Haulage");
  // One line: 1,000 ordered, 400 shipped as a part delivery on two pallets.
  const row = note.getByRole("row").filter({ hasText: `PO-${code}` });
  await expect(row).toContainText("1,000");
  await expect(row).toContainText("400");
  await expect(row).toContainText("Part");
  await expect(row.getByRole("cell").last()).toHaveText("2");
  // The job (works order) the line was made on, next to our order number.
  await expect(note.getByRole("columnheader", { name: "Job #" })).toBeVisible();
  await expect(row.getByRole("cell").nth(2)).toHaveText(String(woNo));
  await expect(note.getByText("Received by")).toBeVisible();
  await expect(note.getByText("Carrier", { exact: true }).first()).toBeVisible();
  // A despatch note carries no prices.
  await expect(note).not.toContainText("$");

  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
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
  await page.goto(`/despatches/${despatchNo}`);
  await expect(page.getByRole("heading", { name: new RegExp(`${despatchNo}`) })).toBeVisible();
  await expect(page.getByRole("link", { name: "Print BOL" })).toHaveCount(0);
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

  await stubPrint(page);
  await page.goto(`/despatches/${no}/print`);
  const note = page.getByRole("article", { name: `BOL ${no}` });
  await expect(note.getByRole("img", { name: "R&L Packaging" })).toBeVisible();

  await page.getByRole("checkbox", { name: "Blind (no RL Packaging)" }).click();
  await expect(note.getByRole("img", { name: "R&L Packaging" })).toHaveCount(0);
  await expect(note).toContainText("Packing slip");
  // No RL Packaging name, barcode, account address or RL's own numbers.
  await expect(note).not.toContainText(/R&?L Packaging/);
  await expect(note.getByRole("img", { name: /^Barcode/ })).toHaveCount(0);
  await expect(note).not.toContainText("1 ZZ Mill Road");
  await expect(note).not.toContainText("ZZ Print");
  await expect(note).not.toContainText("Account");
  await expect(note).not.toContainText(`${line.orderNo}/`);
  await expect(note.getByRole("columnheader", { name: "Job #" })).toHaveCount(0);
  // The goods, the customer's PO, where they go and the signatures stay.
  await expect(note).toContainText("9 ZZ Yard");
  await expect(note).toContainText("Contact: ZZ Dana Dock");
  await expect(note).not.toContainText("Buyerson");
  await expect(note).not.toContainText("dana@zz-test.example");
  await expect(note).toContainText(`PO-${code}`);
  await expect(note.getByRole("row").filter({ hasText: `PO-${code}` })).toContainText("300");
  await expect(note.getByText("Received by")).toBeVisible();

  // Saved on the despatch: a reprint later is blind too.
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Blind (no RL Packaging)" })).toBeChecked();
  await expect(note).toContainText("Packing slip");
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await printCount(page)).toBe(1);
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
  await expect(page.getByRole("article", { name: `BOL ${no}` })).toBeVisible();
  // A blind note names only the consignee; this one went to the account address.
  await expect(page.getByRole("checkbox", { name: "Blind (no RL Packaging)" })).toBeDisabled();
});
