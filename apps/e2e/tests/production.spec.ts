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

/** A ZZ customer with an approved spec and an order line, which raises a works order. */
async function newJob(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Production ${code}` });
  const spec = await rpc<{ specNo: number }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ production carton",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{ line: { worksOrderNo: number | null } }>(
    request,
    "createOrderFromSpec",
    { specNo: spec.specNo, quantity: 1000, price: 1.5, dueOn: businessDaysFromToday(10) },
  );
  const woNo = created.line.worksOrderNo;
  if (woNo === null) throw new Error("the order line raised no works order");
  // A made-up machine for the job's one operation (machine codes are at most 6 characters).
  const machineCode = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", { code: machineCode, description: "ZZ test press" });
  await rpc(request, "addJobOperation", { woNo, seq: 10, machineCode });
  // Every booking names an operator.
  await rpc(request, "upsertReferenceCode", {
    kind: "operator",
    code: `ZZOP${code.slice(-4)}`,
    description: `ZZ Operator ${code}`,
  });
  return { code, woNo, machineCode };
}

test("lists outstanding jobs and opens one", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await page.goto("/production");
  await expect(page.getByRole("heading", { name: "Production" })).toBeVisible();
  await expect(page.getByText("Job sheets to print")).toBeVisible();

  await page.getByRole("textbox", { name: "Search" }).fill(code);
  // The search reaches the server (and the URL) after a pause.
  await expect(page).toHaveURL(new RegExp(`[?&]q=${code}`));
  const row = page.getByRole("row").filter({ hasText: String(woNo) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`ZZ Production ${code}`);
  await expect(row).toContainText("Open");
  await expect(row).toContainText("in 10 days");
  await expect(row).toContainText("To print");

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/production/${woNo}$`));
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Route" })).toBeVisible();
  const route = page.getByRole("list").filter({ hasText: "Material issued" });
  await expect(route.getByText("Material issued", { exact: true })).toBeVisible();
  await expect(route.getByText("In stock", { exact: true })).toBeVisible();
});

test("books production, then to stock, and marks the job sheet printed", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await expect(page.getByRole("heading", { name: `Job ${woNo}` })).toBeVisible();
  await expect(page.getByText("Nothing booked yet")).toBeVisible();

  await page.getByRole("button", { name: "Mark sheet printed" }).click();
  await expect(page.getByText(/Printed .*\d/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark sheet printed" })).toHaveCount(0);

  await page.getByRole("button", { name: "Book production" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Book production" })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Operation" })).toContainText(machineCode);
  await dialog.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("250");
  await dialog.getByRole("spinbutton", { name: "Run hours" }).fill("0.5");
  await dialog.getByRole("button", { name: "Book" }).click();

  await expect(dialog).toBeHidden();
  const bookings = page.getByRole("table").first();
  await expect(bookings.getByRole("row").filter({ hasText: machineCode })).toContainText("250");
  await expect(page.getByText("No pallets yet")).toBeVisible();

  // What came off the machine goes to stock, split over two pallets.
  await expect(page.getByText("250 made and not booked to stock yet.")).toBeVisible();
  await page.getByRole("button", { name: "Book to stock" }).first().click();
  const stock = page.getByRole("dialog");
  await expect(stock.getByRole("heading", { name: "Book to stock" })).toBeVisible();
  await expect(stock.getByRole("spinbutton", { name: "Quantity" })).toHaveValue("250");
  await expect(stock.getByRole("spinbutton", { name: "Pallet 1" })).toHaveValue("250");
  await stock.getByRole("spinbutton", { name: "Pallet 1" }).fill("150");
  await stock.getByRole("button", { name: "Add pallet" }).click();
  await expect(stock.getByRole("spinbutton", { name: "Pallet 2" })).toHaveValue("100");
  await stock.getByRole("button", { name: "Book to stock" }).click();

  await expect(stock).toBeHidden();
  await expect(page.getByText("25%")).toBeVisible();
  await expect(page.getByText("No pallets yet")).toHaveCount(0);
  await expect(page.getByText("Nothing in stock yet")).toHaveCount(0);
});

test("routes a job to another machine: add, change and remove a step", async ({
  page,
  request,
}) => {
  const { code, woNo, machineCode } = await newJob(request);
  const rotary = `ZZR${code.slice(-3)}`;
  await rpc(request, "createMachine", { code: rotary, description: "ZZ test rotary" });
  await page.goto(`/production/${woNo}`);
  const route = page.getByRole("list").filter({ hasText: "Material issued" });
  await expect(route).toContainText(machineCode);

  // Add the rotary after the press.
  await page.getByRole("button", { name: "Add step" }).click();
  const add = page.getByRole("dialog");
  await expect(add.getByRole("heading", { name: "Add a step" })).toBeVisible();
  await expect(add.getByRole("combobox", { name: "Position" })).toContainText(
    `After 10 · ${machineCode}`,
  );
  await add.getByRole("combobox", { name: "Machine" }).click();
  await page.getByRole("option", { name: `${rotary} · ZZ test rotary` }).click();
  await add.getByRole("button", { name: "Add to route" }).click();
  await expect(add).toBeHidden();
  await expect(page.getByText("Material in, 2 operations, stock out")).toBeVisible();
  await expect(route.getByText("ZZ test rotary")).toBeVisible();

  // Move the new step back onto the press.
  await route.getByRole("button", { name: `Change step 20 (${rotary})` }).click();
  await page.getByRole("menuitem", { name: "Change machine" }).click();
  const move = page.getByRole("dialog");
  await move.getByRole("combobox", { name: "New machine" }).click();
  await page.getByRole("option", { name: new RegExp(`^${machineCode} · `) }).click();
  await move.getByRole("button", { name: "Change machine" }).click();
  await expect(move).toBeHidden();
  await expect(route.getByText("ZZ test rotary")).toHaveCount(0);

  // And take it off the route.
  await route.getByRole("button", { name: `Change step 20 (${machineCode})` }).click();
  await page.getByRole("menuitem", { name: "Remove step" }).click();
  const remove = page.getByRole("dialog");
  await remove.getByRole("button", { name: "Remove step" }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByText("Material in, 1 operation, stock out")).toBeVisible();
});

test("explains a booking the server refuses", async ({ page, request }) => {
  const { code, woNo } = await newJob(request);
  await page.goto(`/production/${woNo}`);
  await page.getByRole("button", { name: "Book production" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Operator" }).click();
  await page.getByRole("option", { name: `ZZ Operator ${code}` }).click();
  // Nothing good, scrapped or timed: the server rejects an empty booking.
  await dialog.getByRole("spinbutton", { name: "Good" }).fill("0");
  await dialog.getByRole("button", { name: "Book" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("links to the planning board and explains an unknown job", async ({ page }) => {
  await page.goto("/production");
  await page.getByRole("link", { name: "Planning board" }).click();
  await expect(page).toHaveURL(/\/planning$/);
  await expect(page.getByRole("heading", { name: "Planning", level: 1 })).toBeVisible();

  await page.goto("/production/999999999");
  await expect(page.getByText("Job 999999999 not found")).toBeVisible();
});
