import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessDaysFromToday } from "./dates.ts";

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

/** An approved, costed spec (500 at 1.20 each) for the customer. */
async function componentSpec(request: APIRequestContext, code: string, description: string) {
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description,
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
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
 * hand-assembly step on a made-up work centre (a crew of 4, 200 kits an hour).
 */
async function newKit(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Kits ${code}` });
  const box = await componentSpec(request, code, "ZZ kit box");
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
  const kit = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ shipper kit",
    route: [{ seq: 10, machineCode }],
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: kit.specNo,
    breaks: [{ quantity: 100, priceEach: 9 }],
  });
  return { code, box, pad, kit: kit.specNo };
}

test("enters a kit's components on its spec, orders it, and assembles it", async ({
  page,
  request,
}) => {
  const { box, pad, kit } = await newKit(request);

  // Components are entered on the spec screen.
  await page.goto(`/specs/${kit}`);
  const panel = page.locator("section").filter({ hasText: "Kit components" });
  await expect(panel.getByText("Not a kit")).toBeVisible();
  await panel.getByRole("button", { name: "Add components" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Component 1 spec" }).fill(String(box));
  await dialog.getByRole("button", { name: "Add component" }).click();
  await dialog.getByRole("textbox", { name: "Component 2 spec" }).fill(String(pad));
  await dialog.getByRole("spinbutton", { name: "Component 2 per kit" }).fill("2");
  await dialog.getByRole("button", { name: "Save components" }).click();
  await expect(dialog).toBeHidden();
  const components = panel.getByRole("table", { name: "Components" });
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

  // The component jobs are made on their own and booked to stock.
  await rpc(request, "bookToStock", { woNo: boxJob, quantity: 100 });
  await rpc(request, "bookToStock", { woNo: padJob, quantity: 200 });

  await page.goto(`/production/${kitWoNo}`);
  const kitPanel = page.locator("section").filter({ hasText: "Kit components" });
  await expect(kitPanel).toContainText("0 of 100 kits assembled");
  await expect(kitPanel).toContainText("100 ready to assemble");
  await expect(kitPanel.getByRole("link", { name: String(padJob) })).toBeVisible();

  // Assembly is booked as a crew: kits done and crew size, no hours per operator.
  await kitPanel.getByRole("button", { name: "Assemble kits" }).click();
  const assemble = page.getByRole("dialog");
  await expect(assemble.getByRole("spinbutton", { name: "Kits" })).toHaveValue("100");
  await assemble.getByRole("spinbutton", { name: "Crew" }).fill("3");
  await assemble.getByRole("button", { name: "Assemble" }).click();
  await expect(page.getByText("Assembled 100 kits")).toBeVisible();
  await expect(kitPanel).toContainText("100 of 100 kits assembled");

  // A component job links back to its kit, and the order shows the kit's progress.
  await page.goto(`/production/${padJob}`);
  await expect(page.getByRole("link", { name: `Open kit job ${kitWoNo}` })).toBeVisible();
  await page.goto(`/orders/${created.order.orderNo}`);
  await expect(page.getByText("Kit on line 1")).toBeVisible();
});
