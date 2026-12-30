import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";
import { downloadPdf, squashed } from "./pdf-text.ts";

test.use({ storageState: STAFF_STATE });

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

/** A made-up stock sheet with 500 on a pallet. */
async function stockSheet(request: APIRequestContext, code: string) {
  const grade = await rpc<{ id: number }>(request, "createMaterial", {
    grade: `ZZ${code} 32ECT`,
    description: "ZZ kit board",
  });
  const sheet = await rpc<{ id: number }>(request, "createPart", {
    kind: "board",
    materialId: grade.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost: 1.25,
  });
  const pallet = await rpc<{ id: number }>(request, "adjustStock", {
    confirmSharedStock: true,
    partId: sheet.id,
    quantityDelta: 500,
    reasonText: "ZZ e2e board",
  });
  return { partId: sheet.id, palletId: pallet.id };
}

/** An approved, costed spec (500 at 1.20 each) for the customer, made from a stock sheet. */
async function componentSpec(
  request: APIRequestContext,
  code: string,
  description: string,
  stockBoardPartId?: number,
) {
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
    ...(stockBoardPartId === undefined ? {} : { stockBoardPartId }),
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 500, totalCostPer1000: 1200, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  return spec.specNo;
}

/**
 * A ZZ customer with a box and a pad spec, and a pending kit spec whose route is one
 * hand-assembly step on a made-up work centre (a crew of 4, 200 kits an hour). The box is
 * made from a stock sheet; the pad needs no board.
 */
async function newKit(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Kits ${code}` });
  const board = await stockSheet(request, code);
  const box = await componentSpec(request, code, "ZZ kit box", board.partId);
  const pad = await componentSpec(request, code, "ZZ kit pad");
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", {
    code: machineCode,
    description: "ZZ hand assembly",
    operators: 4,
    runSpeed: 200,
    setupMinutes: 0,
    labourRate: 40,
  });
  const kit = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shipper kit",
    route: [{ seq: 10, machineCode }],
    palletQty: 30,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: kit.specNo,
    breaks: [{ quantity: 100, priceEach: 9 }],
  });
  const crewLead = `ZZ Crew lead ${code}`;
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZCL${code.slice(-4)}`,
    description: crewLead,
  });
  return { code, box, pad, kit: kit.specNo, boardPalletId: board.palletId, crewLead };
}

test("enters a kit's components on its item, orders it, and assembles it", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { box, pad, kit, boardPalletId, crewLead } = await newKit(request);

  // Components are entered on the spec screen.
  await page.goto(`/specs/${kit}`);
  const panel = page.locator("section").filter({ hasText: "Kit components" });
  await expect(panel.getByText("Not a kit")).toBeVisible();
  await panel.getByRole("button", { name: "Add components" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Component 1 item" }).fill(String(box));
  await dialog.getByRole("button", { name: "Add component" }).click();
  await dialog.getByRole("textbox", { name: "Component 2 item" }).fill(String(pad));
  await dialog.getByRole("spinbutton", { name: "Component 2 per kit" }).fill("2");
  await dialog.getByRole("button", { name: "Save components" }).click();
  await expect(dialog).toBeHidden();
  const components = panel.getByRole("group", { name: "Components", exact: true });
  await expect(components.getByRole("row").filter({ hasText: String(box) })).toBeVisible();
  await expect(components.getByRole("row").filter({ hasText: String(pad) })).toContainText("2");
  // 100 kits: a box and two pads at 1.20 each, plus 100 / 200 h x 4 x 40 = 80 of labour.
  const cost = panel.getByRole("table", { name: "Kit cost" }).getByRole("row").nth(1);
  await expect(cost).toContainText("$3.60");
  await expect(cost).toContainText("$0.80");
  await expect(cost).toContainText("$4.40");

  // Ordering the kit raises the kit job and a job for each component.
  await rpc(request, "setSpecStatus", { specNo: kit, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(request, "createOrderFromSpec", {
    specNo: kit,
    quantity: 100,
    price: 9,
    dueOn: businessDaysFromToday(10),
  });
  const kitWoNo = created.line.worksOrderNo!;
  const progress = await rpc<{
    components: Array<{ jobs: Array<{ woNo: number }> }>;
  }>(request, "getKitProgress", { woNo: kitWoNo });
  const [boxJob, padJob] = progress.components.map((c) => c.jobs[0]!.woNo);

  // The component jobs are made on their own and booked to stock, once board is issued.
  await page.goto(`/production/${boxJob}`);
  await expect(page.getByText("Board has not been issued")).toBeVisible();
  await expect(page.getByRole("button", { name: "Book to stock" })).toHaveCount(0);
  await rpc(request, "issueMaterial", { woNo: boxJob, palletId: boardPalletId, quantity: 110 });
  await rpc(request, "bookToStock", { woNo: boxJob, quantity: 100 });
  await rpc(request, "bookToStock", { woNo: padJob, quantity: 200 });

  await page.goto(`/production/${kitWoNo}`);
  const kitPanel = page.locator("section").filter({ hasText: "Kit components" });
  await expect(kitPanel).toContainText("0 of 100 kits assembled");
  await expect(kitPanel).toContainText("100 ready to assemble");
  await expect(kitPanel.getByRole("link", { name: String(padJob) })).toBeVisible();

  // Assembly is booked as a crew: kits done, the crew lead and crew size, no hours per
  // operator. The steps are not booked on their own.
  await expect(page.getByRole("button", { name: "Book production" })).toHaveCount(0);
  await kitPanel.getByRole("button", { name: "Assemble kits" }).click();
  const assemble = page.getByRole("dialog");
  await expect(assemble.getByRole("spinbutton", { name: "Kits" })).toHaveValue("100");
  await assemble.getByRole("spinbutton", { name: "Crew" }).fill("3");
  await assemble.getByRole("combobox", { name: "Crew lead" }).click();
  await page.getByRole("option", { name: crewLead }).click();
  // Full pallets of the kit's 30 and a part pallet for the rest, not four of 25; each can be
  // changed, and they must add up to the kits.
  const pallets = (line: number) =>
    assemble.getByRole("spinbutton", { name: `No. pallets, line ${line}`, exact: true });
  const each = (line: number) =>
    assemble.getByRole("spinbutton", { name: `Qty per pallet, line ${line}`, exact: true });
  await expect(pallets(1)).toHaveValue("3");
  await expect(each(1)).toHaveValue("30");
  await expect(pallets(2)).toHaveValue("1");
  await expect(each(2)).toHaveValue("10");
  const total = assemble.getByTestId("pallet-total");
  await assemble.getByRole("button", { name: "Remove line 2" }).click();
  await expect(total).toContainText("3 pallets");
  await expect(total).toContainText("90 of 100");
  // Two of 30 and one of 40.
  await pallets(1).fill("2");
  await assemble.getByRole("button", { name: "Add line" }).click();
  await expect(each(2)).toHaveValue("40");
  await expect(total).toContainText("3 pallets");
  await expect(total).toContainText("100 of 100");
  await assemble.getByRole("button", { name: "Assemble" }).click();
  await expect(page.getByText("Assembled 100 kits")).toBeVisible();
  await expect(page.getByText(/3 pallets into stock/)).toBeVisible();
  await expect(kitPanel).toContainText("100 of 100 kits assembled");
  await expect(page.getByRole("cell", { name: /^3 people/ }).first()).toBeVisible();
  // Every kit is assembled, so the job is complete.
  await expect(page.getByRole("heading", { name: `Job ${kitWoNo}` })).toContainText("Complete");

  // A component job links back to its kit, and the order shows the kit's progress.
  await page.goto(`/production/${padJob}`);
  await expect(page.getByRole("link", { name: `Open kit job ${kitWoNo}` })).toBeVisible();
  await page.goto(`/orders/${created.order.orderNo}`);
  await expect(page.getByText("Kit on line 1")).toBeVisible();
});

/** A made-up part that is bought rather than made. */
async function foamPart(request: APIRequestContext, code: string) {
  const partNo = `ZZ-FOAM-${code}`;
  const part = await rpc<{ id: number }>(request, "createPart", {
    kind: "other",
    partNo,
    description: "ZZ foam insert",
  });
  return { partId: part.id, partNo };
}

test("buys a kit's bought-in part on a purchase order the buyer confirms", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { code, box, kit } = await newKit(request);
  const { partNo } = await foamPart(request, code);
  const supplierName = `ZZ Foam ${code}`;
  await rpc(request, "createSupplier", { code, name: supplierName });

  // The foam is bought rather than made: it goes on the kit as a part, with who sells it.
  // Wide enough for every column of the components.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/specs/${kit}`);
  const panel = page.locator("section").filter({ hasText: "Kit components" });
  await panel.getByRole("button", { name: "Add components" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Component 1 item" }).fill(String(box));
  await dialog.getByRole("button", { name: "Add bought-in part" }).click();
  await dialog.getByRole("combobox").filter({ hasText: "Choose bought-in part 2" }).click();
  await page
    .getByPlaceholder(/Search/)
    .last()
    .fill(partNo);
  await page.getByRole("option", { name: partNo }).click();
  await dialog.getByRole("spinbutton", { name: "Component 2 per kit" }).fill("2");
  await dialog.getByRole("spinbutton", { name: "Component 2 cost each" }).fill("0.25");
  await dialog.getByRole("combobox", { name: "Component 2 supplier" }).click();
  await page.getByRole("option", { name: supplierName }).click();
  await dialog.getByRole("button", { name: "Save components" }).click();
  await expect(dialog).toBeHidden();
  const foam = panel.getByRole("group", { name: "Components", exact: true }).getByRole("row");
  await expect(foam.filter({ hasText: partNo })).toContainText("Bought in");
  await expect(foam.filter({ hasText: partNo })).toContainText("$0.25");

  await rpc(request, "setSpecStatus", { specNo: kit, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    {
      specNo: kit,
      quantity: 100,
      price: 9,
      dueOn: businessDaysFromToday(10),
      useComponentStock: false,
    },
  );
  const kitWoNo = created.line.worksOrderNo!;

  // Its shortfall is proposed to the buyer, who confirms the PO.
  await page.goto(`/production/${kitWoNo}`);
  const kitPanel = page.locator("section").filter({ hasText: "Kit components" });
  await expect(kitPanel).toContainText("every component made new, none from stock");
  const foamRow = kitPanel.getByRole("row").filter({ hasText: partNo });
  await expect(foamRow).toContainText("200 to order");
  await foamRow.getByRole("link", { name: "Order it" }).click();
  const what = `${partNo} on job ${kitWoNo}`;
  await expect(page.getByRole("spinbutton", { name: `Quantity of ${what}` })).toHaveValue("200");
  await page.getByRole("checkbox", { name: `Order ${what}` }).click();
  await page.getByRole("button", { name: "Order kit parts" }).click();
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(supplierName);
  await expect(page.getByRole("checkbox", { name: `Order ${what}` })).toHaveCount(0);
  await page.goto(`/production/${kitWoNo}`);
  await expect(foamRow.getByRole("link", { name: /^PO \d+$/ })).toBeVisible();
  await expect(foamRow).toContainText("0/200 in");

  // Its job sheet lists what goes into each kit, and where it comes from.
  await page.goto(`/production/${kitWoNo}/print`);
  const sheet = squashed((await downloadPdf(page)).text);
  // The sheet prints its headings in capitals.
  expect(sheet).toContain(squashed("KIT COMPONENTS"));
  expect(sheet).toContain(squashed(partNo));
  expect(sheet).toMatch(/PO\d+/);
});

test("proposes a kit's bought-in part on its minimum order, overs and set-up", async ({
  page,
  request,
}) => {
  const { code, box, kit } = await newKit(request);
  const { partId, partNo } = await foamPart(request, code);
  await rpc(request, "createSupplier", { code, name: `ZZ Foam ${code}` });
  await rpc(request, "setSpecComponents", {
    specNo: kit,
    components: [
      { componentSpecNo: box, qtyPerKit: 1 },
      {
        componentPartId: partId,
        qtyPerKit: 2,
        supplierCode: code,
        unitCost: 0.25,
        moq: 500,
        oversPct: 10,
        setupCost: 40,
      },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo: kit, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    {
      specNo: kit,
      quantity: 100,
      price: 9,
      dueOn: businessDaysFromToday(10),
      useComponentStock: false,
    },
  );
  const what = `${partNo} on job ${created.line.worksOrderNo}`;

  // Wide enough for the buying terms, which a narrower screen leaves out to fit.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order");
  // 100 kits need 200 (220 with overs): the supplier's minimum of 500 is proposed, its $40
  // set-up spread over them: 0.25 + 40 / 500 = 0.33 each.
  const quantity = page.getByRole("spinbutton", { name: `Quantity of ${what}`, exact: true });
  const price = page.getByRole("spinbutton", { name: `Price of ${what}`, exact: true });
  await expect(quantity).toHaveValue("500");
  await expect(price).toHaveValue("0.33");
  await expect(page.getByRole("row").filter({ hasText: partNo })).toContainText(
    "Min. order 500 · 10% overs · $40.00 set-up in the price",
  );
  // Buying more spreads the set-up thinner.
  await quantity.fill("1000");
  await expect(price).toHaveValue("0.29");
});

test("amending a kit line changes its components and keeps it on the history", async ({
  page,
  request,
}) => {
  const { code, box, kit } = await newKit(request);
  const { partId, partNo } = await foamPart(request, code);
  await rpc(request, "setSpecComponents", {
    specNo: kit,
    components: [
      { componentSpecNo: box, qtyPerKit: 1 },
      { componentPartId: partId, qtyPerKit: 2 },
    ],
  });
  await rpc(request, "setSpecStatus", { specNo: kit, status: "approved" });
  const created = await rpc<{ order: { orderNo: number } }>(request, "createOrderFromSpec", {
    specNo: kit,
    quantity: 100,
    price: 9,
    dueOn: businessDaysFromToday(10),
  });

  // The dialog lists what each component will do.
  await page.goto(`/orders/${created.order.orderNo}`);
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: /^Amend quantity/ }).click();
  const amend = page.getByRole("dialog");
  await amend.getByRole("textbox", { name: "Quantity" }).fill("150");
  const changes = amend.getByRole("list", { name: "Kit components" });
  await expect(changes).toContainText("qty 100 → 150");
  await expect(changes).toContainText(`${partNo}: to order 200 → 300`);
  // Left alone, the job and its components do not change.
  await amend.getByRole("checkbox", { name: "Change the job quantity to 150" }).click();
  await expect(changes).toHaveCount(0);
  await amend.getByRole("checkbox", { name: "Change the job quantity to 150" }).click();
  await amend.getByRole("button", { name: "Save amendment" }).click();
  await expect(amend).toBeHidden();
  const history = page.getByRole("list", { name: "Line changes" });
  await expect(history).toContainText("Qty 100 → 150");
  await expect(history).toContainText(`${partNo}: to order 200 → 300`);
});
