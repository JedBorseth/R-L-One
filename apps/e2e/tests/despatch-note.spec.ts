import { expect, test } from "./fixtures.ts";
import { between, downloadPdf } from "./pdf-text.ts";
import { newJob } from "./print-helpers.ts";
import { contains } from "./screen.ts";
import { newSite, readyToShip, shipLine, shippedJob } from "./shipping-helpers.ts";

/** The customer's own address, and another its goods go to. */
const HOME = {
  addressLines: ["1 ZZ Mill Road"],
  city: "Testville",
  region: "BC",
  postcode: "V0V 0V0",
};
const YARD = {
  addressLines: ["9 ZZ Yard"],
  city: "Othertown",
  region: "AB",
  postcode: "T0T 0T0",
  contactName: "ZZ Dana Dock",
  contactEmail: "dana@zz-test.example",
};

test("prints a BOL with both addresses, the pallets and signatures", async ({ page, rpc }) => {
  // A made-up ZZ customer's job, booked to stock on two pallets and shipped to a site.
  const { code, lineId, woNo } = await newJob(rpc);
  await rpc.updateCustomer({
    code,
    ...HOME,
    deliveryInstructions: "ZZ dock 4, mornings only",
  });
  const site = await newSite(rpc, code, { ...YARD, phone: "555-0142" });
  await rpc.bookToStock({ woNo, quantity: 400, pallets: [{ quantity: 250 }, { quantity: 150 }] });
  const { despatchNo: no } = await shipLine(rpc, code, lineId, 400, {
    deliveryAddressId: site.id,
    haulier: "ZZ Haulage",
    narrative: "ZZ gate 2",
  });

  await page.goto(`/despatches/${no}`);
  await page.getByRole("link", { name: "Print BOL" }).click();
  await expect(page).toHaveURL(new RegExp(`/despatches/${no}/print$`));

  // The BOL is a PDF (components/despatch/pdf/): what it says is what the customer gets.
  const { fileName, text, pages } = await downloadPdf(page);
  expect(fileName).toMatch(new RegExp(`BOL ${no} - \\d{4}-\\d{2}-\\d{2}\\.pdf$`));
  expect(pages).toHaveLength(1);
  contains(text, "Bill of lading · packing slip", `BOL no. ${no}`);
  // Sold to the account address, shipped to the site.
  const soldTo = between(text, "SOLD TO", "SHIP TO");
  contains(soldTo, "1 ZZ Mill Road", "Testville BC");
  const shipTo = between(text, "SHIP TO", "Delivery");
  contains(shipTo, "9 ZZ Yard", "Othertown AB");
  // Who to ask for at the site, and its phone; never their email.
  contains(shipTo, "Contact: ZZ Dana Dock", "Tel. 555-0142");
  expect(text).not.toContain("dana@zz-test.example");
  contains(text, "ZZ dock 4, mornings only", "ZZ gate 2", "ZZ Haulage");
  // One line on the job (works order) it was made on: 1,000 ordered, 400 shipped as a part
  // delivery on two pallets.
  expect(text).toContain("JOB #");
  const row = between(text, `PO-${code}`, "Total");
  expect(row).toContain(String(woNo));
  expect(row.trim()).toMatch(/ 1,000 400 Part 600 to follow 2$/);
  contains(text, "RECEIVED BY", "CARRIER");
  // A despatch note carries no prices.
  expect(text).not.toContain("$");

  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
});

test("a cancelled despatch has no note to print", async ({ page, rpc }) => {
  const { despatchNo } = await shippedJob(rpc, 100);
  await rpc.cancelDespatch({ despatchNo, reason: "ZZ test" });
  await page.goto(`/despatches/${despatchNo}/print`);
  await expect(page.getByText(/is cancelled: nothing was shipped on it/)).toBeVisible();
});

test("prints a blind BOL without RL Packaging's details, and keeps it blind", async ({
  page,
  rpc,
}) => {
  const { code, orderNo, lineId } = await readyToShip(rpc, 300);
  await rpc.updateCustomer({ code, ...HOME });
  const site = await newSite(rpc, code, { ...YARD, name: "ZZ End Customer" });
  // The customer's own people stay off it.
  await rpc.createContact({
    customerCode: code,
    forename: "ZZ Bea",
    surname: "Buyerson",
    jobTitle: "Buyer",
  });
  const { despatchNo: no } = await shipLine(rpc, code, lineId, 300, {
    deliveryAddressId: site.id,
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
  expect(text).not.toContain(`${orderNo}/`);
  expect(text).not.toContain("JOB #");
  // The goods, the customer's PO, where they go and the signatures stay.
  contains(text, "9 ZZ Yard", "Contact: ZZ Dana Dock");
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

test("never prints blind to the customer's own address", async ({ page, rpc }) => {
  const { despatchNo: no } = await shippedJob(rpc, 100);

  await page.goto(`/despatches/${no}/print`);
  expect((await downloadPdf(page)).text).toContain(`BOL no. ${no}`);
  // A blind note names only the consignee; this one went to the account address.
  await expect(page.getByRole("checkbox", { name: "Blind (no RL Packaging)" })).toBeDisabled();
  await expect(page.getByText("Only to a named delivery address.")).toBeVisible();
});
