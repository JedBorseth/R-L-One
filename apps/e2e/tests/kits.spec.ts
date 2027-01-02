import type { Page } from "@playwright/test";
import { expect, type Rpc, test } from "./fixtures.ts";
import { palletLines } from "./jobs.ts";
import { prints, squashed } from "./pdf-text.ts";
import { jobSheet } from "./print-helpers.ts";
import {
  addCode,
  approvedItem,
  closeWith,
  customerNamed,
  orderItem,
  stockSheet,
} from "./records.ts";
import { choose, openDialog, pickAction, press, rowWith, says, shows } from "./screen.ts";

/** The Kit components panel of an item or of a kit's job. */
const kitComponents = (page: Page) => page.locator("section").filter({ hasText: "Kit components" });

/**
 * A ZZ customer with a box and a pad spec, costed at 1.20 each, and a pending kit spec whose route
 * is one hand-assembly step on a made-up work centre (a crew of 4, 200 kits an hour). The box is
 * made from a stock sheet; the pad needs no board.
 */
async function newKit(rpc: Rpc) {
  const code = await customerNamed(rpc, "ZZ Kits");
  const board = await stockSheet(rpc, { quantity: 500 });
  const breaks = [{ quantity: 500, totalCostPer1000: 1200, priceEach: 2 }];
  const box = await approvedItem(rpc, code, "ZZ kit box", {
    breaks,
    stockBoardPartId: board.partId,
  });
  const pad = await approvedItem(rpc, code, "ZZ kit pad", { breaks });
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc.createMachine({
    code: machineCode,
    description: "ZZ hand assembly",
    operators: 4,
    runSpeed: 200,
    setupMinutes: 0,
    labourRate: 40,
  });
  const kit = await rpc.createSpec({
    customerCode: code,
    description: "ZZ shipper kit",
    route: [{ seq: 10, machineCode }],
    palletQty: 30,
  });
  await rpc.setSpecQtyBreaks({ specNo: kit.specNo, breaks: [{ quantity: 100, priceEach: 9 }] });
  const crewLead = `ZZ Crew lead ${code}`;
  await addCode(rpc, "operator", `ZZCL${code.slice(-4)}`, crewLead);
  return { code, box, pad, kit: kit.specNo, boardPalletId: board.palletId, crewLead };
}

test("enters a kit's components on its item, orders it, and assembles it", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { box, pad, kit, boardPalletId, crewLead } = await newKit(rpc);

  // Components are entered on the spec screen.
  await page.goto(`/specs/${kit}`);
  const panel = kitComponents(page);
  await expect(panel.getByText("Not a kit")).toBeVisible();
  const dialog = await openDialog(panel, "Add components");
  await dialog.getByRole("textbox", { name: "Component 1 item" }).fill(String(box));
  await press(dialog, "Add component");
  await dialog.getByRole("textbox", { name: "Component 2 item" }).fill(String(pad));
  await dialog.getByRole("spinbutton", { name: "Component 2 per kit" }).fill("2");
  await closeWith(dialog, "Save components");
  const components = panel.getByRole("group", { name: "Components", exact: true });
  await expect(rowWith(components, String(box))).toBeVisible();
  await expect(rowWith(components, String(pad))).toContainText("2");
  // 100 kits: a box and two pads at 1.20 each, plus 100 / 200 h x 4 x 40 = 80 of labour.
  const cost = panel.getByRole("table", { name: "Kit cost" }).getByRole("row").nth(1);
  await says(cost, "$3.60", "$0.80", "$4.40");
  // Its machine has a labour rate, so there is none to warn of.
  await expect(panel.getByText("No labour rate in Setup")).toHaveCount(0);

  // Ordering the kit raises the kit job and a job for each component.
  await rpc.setSpecStatus({ specNo: kit, status: "approved" });
  const { orderNo, woNo: kitWoNo } = await orderItem(rpc, kit, 100, { price: 9 });
  const progress = await rpc.getKitProgress({ woNo: kitWoNo });
  const [boxJob, padJob] = progress!.components.map((c) => c.jobs[0]!.woNo);

  // The component jobs are made on their own and booked to stock, once board is issued.
  await page.goto(`/production/${boxJob}`);
  await expect(page.getByText("Board has not been issued")).toBeVisible();
  await expect(page.getByRole("button", { name: "Book to stock" })).toHaveCount(0);
  await rpc.issueMaterial({ woNo: boxJob, palletId: boardPalletId, quantity: 110 });
  await rpc.bookToStock({ woNo: boxJob, quantity: 100 });
  await rpc.bookToStock({ woNo: padJob, quantity: 200 });

  await page.goto(`/production/${kitWoNo}`);
  const kitPanel = kitComponents(page);
  await says(kitPanel, "0 of 100 kits assembled", "100 ready to assemble");
  await expect(kitPanel.getByRole("link", { name: String(padJob) })).toBeVisible();

  // Assembly is booked as a crew: kits done, the crew lead and crew size, no hours per
  // operator. The steps are not booked on their own.
  await expect(page.getByRole("button", { name: "Book production" })).toHaveCount(0);
  const assemble = await openDialog(kitPanel, "Assemble kits");
  await expect(assemble.getByRole("spinbutton", { name: "Kits" })).toHaveValue("100");
  await assemble.getByRole("spinbutton", { name: "Crew" }).fill("3");
  await choose(assemble, "Crew lead", crewLead);
  // Full pallets of the kit's 30 and a part pallet for the rest, not four of 25; each can be
  // changed, and they must add up to the kits.
  const { pallets, each } = palletLines(assemble);
  await expect(pallets(1)).toHaveValue("3");
  await expect(each(1)).toHaveValue("30");
  await expect(pallets(2)).toHaveValue("1");
  await expect(each(2)).toHaveValue("10");
  await press(assemble, "Remove line 2");
  // Two of 30 and one of 40.
  await pallets(1).fill("2");
  await press(assemble, "Add line");
  await expect(each(2)).toHaveValue("40");
  await press(assemble, "Assemble");
  await shows(page, "Assembled 100 kits", /3 pallets into stock/);
  await expect(kitPanel).toContainText("100 of 100 kits assembled");
  await expect(page.getByRole("cell", { name: /^3 people/ }).first()).toBeVisible();
  // Every kit is assembled, so the job is complete.
  await expect(page.getByRole("heading", { name: `Job ${kitWoNo}` })).toContainText("Complete");

  // A component job links back to its kit, and the order shows the kit's progress.
  await page.goto(`/production/${padJob}`);
  await expect(page.getByRole("link", { name: `Open kit job ${kitWoNo}` })).toBeVisible();
  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByText("Kit on line 1")).toBeVisible();
});

/** A made-up part that is bought rather than made. */
async function foamPart(rpc: Rpc, code: string) {
  const partNo = `ZZ-FOAM-${code}`;
  const part = await rpc.createPart({ kind: "other", partNo, description: "ZZ foam insert" });
  return { partId: part.id, partNo };
}

test("buys a kit's bought-in part on a purchase order the buyer confirms", async ({
  page,
  rpc,
}) => {
  test.setTimeout(90_000);
  const { code, box, kit } = await newKit(rpc);
  const { partNo } = await foamPart(rpc, code);
  const supplierName = `ZZ Foam ${code}`;
  await rpc.createSupplier({ code, name: supplierName });

  // The foam is bought rather than made: it goes on the kit as a part, with who sells it.
  // Wide enough for every column of the components.
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`/specs/${kit}`);
  const panel = kitComponents(page);
  const dialog = await openDialog(panel, "Add components");
  await dialog.getByRole("textbox", { name: "Component 1 item" }).fill(String(box));
  await press(dialog, "Add bought-in part");
  await page
    .getByPlaceholder(/Search/)
    .last()
    .fill(partNo);
  await page.getByRole("option", { name: partNo }).click();
  await dialog.getByRole("spinbutton", { name: "Component 2 per kit" }).fill("2");
  await dialog.getByRole("spinbutton", { name: "Component 2 cost each" }).fill("0.25");
  await choose(dialog, "Component 2 supplier", supplierName);
  await closeWith(dialog, "Save components");
  const foam = panel.getByRole("group", { name: "Components", exact: true }).getByRole("row");
  await says(foam.filter({ hasText: partNo }), "Bought in", "$0.25");

  await rpc.setSpecStatus({ specNo: kit, status: "approved" });
  const terms = { price: 9, useComponentStock: false };
  const { woNo: kitWoNo } = await orderItem(rpc, kit, 100, terms);

  // Its shortfall is proposed to the buyer, who confirms the PO.
  await page.goto(`/production/${kitWoNo}`);
  const kitPanel = kitComponents(page);
  await expect(kitPanel).toContainText("every component made new, none from stock");
  const foamRow = rowWith(kitPanel, partNo);
  await expect(foamRow).toContainText("200 to order");
  await foamRow.getByRole("link", { name: "Order it" }).click();
  const what = `${partNo} on job ${kitWoNo}`;
  await expect(page.getByRole("spinbutton", { name: `Quantity of ${what}` })).toHaveValue("200");
  await page.getByRole("checkbox", { name: `Order ${what}` }).click();
  await press(page, "Order kit parts");
  const raised = page.getByRole("status").filter({ hasText: "Raised:" });
  await expect(raised).toContainText(supplierName);
  await expect(page.getByRole("checkbox", { name: `Order ${what}` })).toHaveCount(0);
  await page.goto(`/production/${kitWoNo}`);
  await expect(foamRow.getByRole("link", { name: /^PO \d+$/ })).toBeVisible();
  await expect(foamRow).toContainText("0/200 in");

  // Its job sheet lists what goes into each kit, and where it comes from.
  const sheet = squashed((await jobSheet(page, kitWoNo)).text);
  // The sheet prints its headings in capitals.
  prints(sheet, "KIT COMPONENTS", partNo);
  expect(sheet).toMatch(/PO\d+/);
});

test("proposes a kit's bought-in part on its minimum order, overs and set-up", async ({
  page,
  rpc,
}) => {
  const { code, box, kit } = await newKit(rpc);
  const { partId, partNo } = await foamPart(rpc, code);
  await rpc.createSupplier({ code, name: `ZZ Foam ${code}` });
  await rpc.setSpecComponents({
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
  await rpc.setSpecStatus({ specNo: kit, status: "approved" });
  const { woNo } = await orderItem(rpc, kit, 100, { price: 9, useComponentStock: false });
  const what = `${partNo} on job ${woNo}`;

  // Wide enough for the buying terms, which a narrower screen leaves out to fit.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.goto("/board-to-order");
  // 100 kits need 200 (220 with overs): the supplier's minimum of 500 is proposed, its $40
  // set-up spread over them: 0.25 + 40 / 500 = 0.33 each.
  const quantity = page.getByRole("spinbutton", { name: `Quantity of ${what}`, exact: true });
  const price = page.getByRole("spinbutton", { name: `Price of ${what}`, exact: true });
  await expect(quantity).toHaveValue("500");
  await expect(price).toHaveValue("0.33");
  await says(rowWith(page, partNo), "Min. order 500 · 10% overs · $40.00 set-up in the price");
  // Buying more spreads the set-up thinner.
  await quantity.fill("1000");
  await expect(price).toHaveValue("0.29");
});

test("amending a kit line changes its components and keeps it on the history", async ({
  page,
  rpc,
}) => {
  const { code, box, kit } = await newKit(rpc);
  const { partId, partNo } = await foamPart(rpc, code);
  await rpc.setSpecComponents({
    specNo: kit,
    components: [
      { componentSpecNo: box, qtyPerKit: 1 },
      { componentPartId: partId, qtyPerKit: 2 },
    ],
  });
  await rpc.setSpecStatus({ specNo: kit, status: "approved" });
  const { orderNo } = await orderItem(rpc, kit, 100, { price: 9 });

  // The dialog lists what each component will do.
  await page.goto(`/orders/${orderNo}`);
  await pickAction(page, "Actions for line 1", /^Amend quantity/);
  const amend = page.getByRole("dialog");
  await amend.getByRole("textbox", { name: "Quantity" }).fill("150");
  const changes = amend.getByRole("list", { name: "Kit components" });
  await says(changes, "qty 100 → 150", `${partNo}: to order 200 → 300`);
  // Left alone, the job and its components do not change.
  await amend.getByRole("checkbox", { name: "Change the job quantity to 150" }).click();
  await expect(changes).toHaveCount(0);
  await amend.getByRole("checkbox", { name: "Change the job quantity to 150" }).click();
  await closeWith(amend, "Save amendment");
  const history = page.getByRole("list", { name: "Line changes" });
  await says(history, "Qty 100 → 150", `${partNo}: to order 200 → 300`);
});
