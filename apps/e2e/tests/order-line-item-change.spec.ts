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
    exit?: { _tag: string; value?: unknown; cause?: unknown };
  }>;
  const exit = messages.find((m) => m._tag === "Exit")?.exit;
  if (exit?._tag !== "Success") throw new Error(`${tag} failed: ${body}`);
  return exit.value as A;
}

/** A customer's approved box, ordered with a job: the box was drawn 18 5/16" long. */
async function orderedBox(request: APIRequestContext) {
  const code = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Item change ${code}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ test RSC",
    length16ths: 293,
    width16ths: 200,
    depth16ths: 168,
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 1.5 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  const created = await rpc<{
    order: { orderNo: number };
    line: { worksOrderNo: number | null };
  }>(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 1000,
    price: 1.5,
    dueOn: businessDaysFromToday(10),
  });
  return {
    code,
    specNo: spec.specNo,
    orderNo: created.order.orderNo,
    woNo: created.line.worksOrderNo!,
  };
}

test("puts a line on the corrected version, and its job sheet prints the new size", async ({
  page,
  request,
}) => {
  const { specNo, orderNo, woNo } = await orderedBox(request);
  // The ordered version is frozen: the fix is a new version, approved.
  await rpc(request, "raiseSpecVersion", { specNo, versionReason: "ZZ wrong length" });
  await rpc(request, "updateSpecVersion", { specNo, versionNo: 2, length16ths: 300 });
  await rpc(request, "setSpecStatus", { specNo, versionNo: 2, status: "approved" });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Change item or version…" }).click();
  const dialog = page.getByRole("dialog", { name: "Change line 1's item" });
  await expect(dialog).toBeVisible();
  // The latest version is proposed.
  await expect(dialog.getByRole("combobox", { name: "Version" })).toContainText(`${specNo}.1`);
  await dialog.getByRole("button", { name: "Change item" }).click();

  const done = page.getByRole("dialog", { name: `Line 1 is now for ${specNo}.1` });
  await expect(done).toBeVisible();
  await expect(done).toContainText("Its job moved with it.");
  await expect(done).toContainText(`Job ${woNo} is now for ${specNo}.1: print its job sheet.`);
  await expect(done.getByRole("link", { name: "Print job sheet" })).toBeVisible();
  await done.getByRole("button", { name: "Done" }).click();

  await expect(page.getByRole("row").filter({ hasText: `${specNo}.1` })).toBeVisible();
  const sheet = await rpc<{ length16ths: number; versionNo: number }>(request, "getJobSheet", {
    woNo,
  });
  expect(sheet).toMatchObject({ length16ths: 300, versionNo: 2 });
});

test("cancelling a line whose job made boxes asks where they go", async ({ page, request }) => {
  const { orderNo, woNo } = await orderedBox(request);
  await rpc(request, "bookToStock", { woNo, quantity: 250, reason: "ZZ e2e made wrong" });

  await page.goto(`/orders/${orderNo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(orderNo));
  await page.getByRole("button", { name: "Actions for line 1" }).click();
  await page.getByRole("menuitem", { name: "Cancel line…" }).click();
  const dialog = page.getByRole("dialog", { name: "Cancel line 1?" });
  await expect(dialog).toContainText(`Job ${woNo} has started, so it is completed as it stands`);
  const confirm = dialog.getByRole("button", { name: "Cancel line", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("radio", { name: "Write them off to waste" }).check();
  await confirm.click();

  await expect(page.getByText("Line 1 cancelled")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "ZZ test RSC" })).toContainText("Cancelled");
  const job = await rpc<{ status: string }>(request, "getWorksOrder", { woNo });
  expect(job.status).toBe("complete");
});
