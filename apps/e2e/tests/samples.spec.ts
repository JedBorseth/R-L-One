import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";

// Wide enough that neither samples table leaves out who asked, the job's progress or the reply.
test.use({ storageState: STAFF_STATE, viewport: { width: 2200, height: 1000 } });

/** A made-up account code (tests only use codes starting with ZZ). */
const testCode = () =>
  `ZZ${(Date.now().toString(36) + Math.random().toString(36).slice(2, 4)).toUpperCase().slice(-6)}`;

/** Calls a staff RPC with the signed-in cookies and returns its success value. */
async function rpc<A = unknown>(
  request: APIRequestContext,
  tag: string,
  payload: unknown,
): Promise<A> {
  const response = await request.post("/rpc", {
    headers: { "content-type": "application/json" },
    data: { _tag: "Request", id: "1", tag, payload, headers: [] },
  });
  const body = await response.text();
  const messages = JSON.parse(body) as Array<{
    _tag: string;
    exit?: { _tag: string; value?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A made-up customer with one spec. */
async function newSpec(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Samples ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: `ZZ sample item ${code}`,
    customerRef: `REF-${code}`,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  return { code, specNo: spec.specNo };
}

test("a new sample on a customer's page offers only their items, and on a phone its buttons fit", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  const other = await newSpec(request);
  await rpc(request, "createSpecSample", { specNo, requestedOn: businessDaysFromToday(0) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/customers/${code}?tab=samples`);
  const reply = page.getByRole("button", { name: /Record reply/ });
  for (const button of [page.getByRole("button", { name: /^Mark sample/ }), reply]) {
    await expect(button).toBeInViewport({ ratio: 1, timeout: 30_000 });
  }

  await page.getByRole("button", { name: "New sample", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New sample request" });
  await dialog.getByRole("combobox", { name: "Item" }).click();
  await expect(page.getByRole("option").filter({ hasText: specNo })).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByPlaceholder("Item no., customer ref or description…").fill(`REF-${other.code}`);
  await expect(page.getByText("None of this customer's unapproved items match.")).toBeVisible();
});

test("requests a sample from the samples list and records the customer's approval", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  const due = businessDaysFromToday(7);

  await page.goto(`/samples?customer=${code}`);
  await expect(page.getByRole("heading", { name: "Samples", level: 1 })).toBeVisible();
  await expect(page.getByText("No samples match.")).toBeVisible();

  await page.getByRole("button", { name: "New sample request" }).click();
  const dialog = page.getByRole("dialog", { name: "New sample request" });
  await dialog.getByRole("combobox", { name: "Item" }).click();
  await page.getByPlaceholder("Item no., customer ref or description…").fill(`REF-${code}`);
  await page
    .getByRole("option")
    .filter({ hasText: String(specNo) })
    .click();
  await dialog.getByRole("spinbutton", { name: "Quantity" }).fill("3");
  await dialog.getByRole("combobox", { name: "Requested by" }).fill("ZZ Rep");
  await dialog.getByLabel("Due").fill(due);
  await dialog.getByRole("textbox", { name: "Notes" }).fill("Two plain, one printed");
  await dialog.getByRole("button", { name: "Request sample" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("ZZ Rep");
  await expect(row).toContainText("Pending");

  await row.getByRole("button", { name: /Record reply/ }).click();
  const reply = page.getByRole("dialog", { name: "Record reply" });
  await expect(reply).toContainText(`Sample 1 of item ${specNo} (3 off)`);
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply.getByText("Choose approved or rejected")).toBeVisible();
  await reply.getByRole("radio", { name: "Approved" }).click();
  await reply.getByRole("combobox", { name: "Approved or rejected by" }).fill("ZZ Buyer");
  await reply.getByRole("textbox", { name: "Notes" }).fill("Good to go");
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply).toBeHidden();

  await expect(row).toContainText("Approved");
  await expect(row).toContainText("ZZ Buyer");
  await expect(row).toContainText("Good to go");
  await expect(row.getByRole("button", { name: /Record reply/ })).toHaveCount(0);
});

test("picks an approved item for a sample only once approved items are included", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  // An item needs a price on every quantity break before it is approved.
  await rpc(request, "setSpecQtyBreaks", {
    specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo, status: "approved" });

  await page.goto(`/samples?customer=${code}`);
  await expect(page.getByText("No samples match.")).toBeVisible();
  await page.getByRole("button", { name: "New sample request" }).click();
  const dialog = page.getByRole("dialog", { name: "New sample request" });
  const item = dialog.getByRole("combobox", { name: "Item" });
  const includeApproved = dialog.getByRole("checkbox", { name: "Include approved items" });
  const search = page.getByPlaceholder("Item no., customer ref or description…");
  const option = page.getByRole("option").filter({ hasText: specNo });
  await expect(includeApproved).not.toBeChecked();

  // Approved items are left out to start with, and the empty list says how to see them.
  await item.click();
  await search.fill(`REF-${code}`);
  await expect(
    page.getByText(
      "No unapproved items match. Tick “Include approved items” to look through those too.",
    ),
  ).toBeVisible();
  await expect(option).toHaveCount(0);
  // Escape closes the picker, not the dialog.
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(dialog).toBeVisible();

  await includeApproved.check();
  await item.click();
  await search.fill(`REF-${code}`);
  await expect(option).toContainText("Approved");
  await option.click();
  await expect(item).toContainText(specNo);

  // Leaving approved items out again clears the approved item that was picked.
  await includeApproved.uncheck();
  await expect(item).toContainText("Choose an item…");

  await includeApproved.check();
  await item.click();
  await search.fill(`REF-${code}`);
  await option.click();
  await expect(item).toContainText(specNo);
  await dialog.getByRole("spinbutton", { name: "Quantity" }).fill("1");
  await dialog.getByRole("button", { name: "Request sample" }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(specNo);
  await expect(row).toContainText("Pending");

  // From the item's own page the item is already chosen, so there is nothing to include.
  await page.goto(`/specs/${specNo}?tab=samples`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Samples", exact: true }),
  });
  await expect(panel.getByRole("row").filter({ hasText: "Pending" })).toHaveCount(1);
  await panel.getByRole("button", { name: "New sample" }).click();
  await expect(dialog).toContainText(`A sample of item ${specNo}`);
  await expect(includeApproved).toHaveCount(0);
});

test("requests a sample on the item page and records a rejection", async ({ page, request }) => {
  const { specNo } = await newSpec(request);

  await page.goto(`/specs/${specNo}?tab=samples`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Samples", exact: true }),
  });
  await expect(panel.getByText("No samples.")).toBeVisible();

  await panel.getByRole("button", { name: "New sample" }).click();
  const dialog = page.getByRole("dialog", { name: "New sample request" });
  await expect(dialog).toContainText(`A sample of item ${specNo}`);
  await dialog.getByRole("spinbutton", { name: "Quantity" }).fill("2");
  await dialog.getByRole("combobox", { name: "Requested by" }).fill("ZZ Rep");
  await dialog.getByRole("button", { name: "Request sample" }).click();
  await expect(dialog).toBeHidden();

  // The item's only sample, under the headings.
  const row = panel.getByRole("row").nth(1);
  await expect(row).toContainText("Pending");

  await row.getByRole("button", { name: /Record reply/ }).click();
  const reply = page.getByRole("dialog", { name: "Record reply" });
  await reply.getByRole("radio", { name: "Rejected" }).click();
  await reply.getByRole("combobox", { name: "Approved or rejected by" }).fill("ZZ Buyer");
  await reply.getByRole("textbox", { name: "Notes" }).fill("Flaps too short");
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply).toBeHidden();

  await expect(row).toContainText("Rejected");
  await expect(row).toContainText("ZZ Buyer");
  await expect(row).toContainText("Flaps too short");
});

test("changes a pending sample request and shows the item's reference and size", async ({
  page,
  request,
}) => {
  const { code, specNo } = await newSpec(request);
  await rpc(request, "createSpecSample", { specNo, quantity: 2, requestedBy: "ZZ Rep" });
  const due = businessDaysFromToday(9);

  await page.goto(`/samples?customer=${code}`);
  const row = page.getByRole("row").filter({ hasText: code });
  await expect(row).toContainText(`REF-${code}`);
  // Sized as the item list and item page print it.
  await expect(row).toContainText("18.3125″ × 12.5″ × 10.5″");

  await row.getByRole("button", { name: /^More for sample 1/ }).click();
  await page.getByRole("menuitem", { name: "Change" }).click();
  const dialog = page.getByRole("dialog", { name: "Change sample request" });
  await expect(dialog.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("2");
  await dialog.getByRole("spinbutton", { name: "Quantity" }).fill("6");
  await dialog.getByLabel("Due").fill(due);
  await dialog.getByRole("textbox", { name: "Notes" }).fill("ZZ six printed");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByRole("cell").filter({ hasText: /^6$/ })).toHaveCount(1);

  // The item page's Samples tab shows the changed notes.
  await page.goto(`/specs/${specNo}?tab=samples`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Samples", exact: true }),
  });
  const panelRow = panel.getByRole("row").nth(1);
  await expect(panelRow).toContainText("ZZ six printed");

  // Once the customer has answered, the request can no longer be changed.
  await panelRow.getByRole("button", { name: /Record reply/ }).click();
  const reply = page.getByRole("dialog", { name: "Record reply" });
  await reply.getByRole("radio", { name: "Approved" }).click();
  await reply.getByRole("button", { name: "Save reply" }).click();
  await expect(reply).toBeHidden();
  await expect(panelRow).toContainText("Approved");
  await expect(panelRow.getByRole("button", { name: /^More for sample/ })).toHaveCount(0);
});

test("makes a requested sample on a job of its own, and nothing goes into stock", async ({
  page,
  request,
}) => {
  test.slow();
  const code = testCode();
  const machineCode = `ZZ${code.slice(-4)}`;
  const operator = `ZZOP${code.slice(-4)}`;
  const material = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `${code}B`,
    description: "ZZ e2e sample board",
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 50,
    reasonText: "ZZ e2e board",
  });
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ sample table" });
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: operator,
    description: `ZZ Operator ${code}`,
  });
  const { specNo, code: customer } = await newSpec(request);
  await rpc(request, "createSpecSample", {
    specNo,
    quantity: 4,
    dueOn: businessDaysFromToday(7),
    notes: "ZZ two plain, two printed",
  });

  // A second address, not the account's default: the sample still goes to the account's own.
  await rpc(request, "createDeliveryAddress", {
    customerCode: customer,
    name: "ZZ Other Warehouse",
    addressLines: ["7 ZZ Way"],
    city: "Othertown",
  });

  // The item is not approved, which is no bar; what it lacks is named.
  await page.goto("/samples?making=to_make");
  const row = page.getByRole("row").filter({ hasText: specNo });
  await expect(row).toContainText("To make");
  const make = row.getByRole("button", { name: `Make sample 1 of item ${specNo}` });
  await make.click();
  await expect(page.getByText(/It still needs a route, a board and a sheet size/)).toBeVisible();

  await rpc(request, "updateSpecVersion", { specNo, stockBoardPartId: sheet.id });
  await rpc(request, "setSpecRoute", { specNo, route: [{ seq: 10, machineCode }] });
  await page.goto(`/specs/${specNo}?tab=samples`);
  const panel = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Samples", exact: true }),
  });
  const panelRow = panel.getByRole("row").filter({ hasText: "ZZ two plain" });
  await panelRow.getByRole("button", { name: /Make sample 1/ }).click();
  await expect(panelRow).toContainText("Being made");
  await expect(panelRow).toContainText(`0 of 4 made · next on ${machineCode}`);

  // The job says what it is, on its page and on its sheet.
  await panelRow.getByRole("link", { name: /^\d+$/ }).click();
  await expect(page.getByText("Loading…", { exact: true })).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("Sample 1", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("ZZ two plain, two printed")).toBeVisible();
  const woNo = Number(new URL(page.url()).pathname.split("/").at(-1));
  await page.goto(`/production/${woNo}/print`);
  const docket = squashed((await downloadPdf(page)).text);
  expect(docket).toContain("·SAMPLE1");
  expect(docket).toContain(squashed("not for stock. ZZ two plain, two printed"));

  // Made like any job: board issued, then its last step booked complete.
  await rpc(request, "issueMaterial", { woNo, palletId: pallet.id, quantity: 4 });
  const job = await rpc<{ operations: Array<{ id: number }> }>(request, "getWorksOrder", { woNo });
  await page.goto(`/production/${woNo}`);
  await rpc(request, "bookProduction", {
    operationId: job.operations[0]!.id,
    goodQty: 4,
    runHours: 0.5,
    operatorCode: operator,
    completeOperation: true,
  });
  await page.reload();
  await expect(page.getByText("Complete", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Book to stock" })).toHaveCount(0);
  await expect(page.getByText(/not booked to stock yet/)).toHaveCount(0);

  // Made, and still waiting for the customer.
  await page.goto("/samples?making=made");
  await expect(row).toContainText("Made");
  await expect(row).toContainText("4 of 4 made");
  await expect(row).toContainText("Pending");

  // Sent from the customer's own Samples tab, to an address staff can change first.
  await page.goto(`/customers/${customer}?tab=samples`);
  await row.getByRole("button", { name: /^Mark sample 1 .* as sent$/ }).click();
  const send = page.getByRole("dialog", { name: "Mark sample as sent" });
  await expect(send.getByRole("textbox", { name: "Ship to" })).toHaveValue(
    new RegExp(`ZZ Samples ${customer}`),
  );
  await send.getByRole("textbox", { name: "Ship to" }).fill("ZZ Buyer\n1 ZZ Road\nZZ Town BC");
  await send.getByRole("textbox", { name: "Sent by" }).fill("ZZ Courier");
  await send.getByRole("textbox", { name: "Tracking no." }).fill("ZZ-TRACK-1");
  await send.getByRole("button", { name: "Mark as sent" }).click();
  await expect(send).toBeHidden();
  await expect(row.getByRole("button", { name: /^Mark sample 1/ })).toHaveCount(0);

  // The slip that goes in the parcel.
  await row.getByRole("link", { name: /^Packing slip for sample 1/ }).click();
  await expect(page).toHaveURL(/\/samples\/\d+\/packing-slip$/);
  const slip = squashed((await downloadPdf(page)).text);
  expect(slip).toContain(squashed("ZZ Buyer 1 ZZ Road ZZ Town BC"));
  expect(slip).toContain(squashed("ZZ Courier"));
  expect(slip).toContain("ZZ-TRACK-1");
  expect(slip).toContain(squashed(`Sample 1 of item ${specNo}`));
  expect(slip).toContain(`REF-${customer}`);
});
