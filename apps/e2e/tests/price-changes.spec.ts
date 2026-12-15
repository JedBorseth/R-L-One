import { type APIRequestContext, expect, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";

test.use({ storageState: STAFF_STATE });

/** A made-up code (tests only use codes starting with ZZ). */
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

test("changes a supplier's purchase prices by a % and keeps the history", async ({
  page,
  request,
}) => {
  const code = testCode();
  await rpc(request, "createSupplier", { code, name: `ZZ Board Mill ${code}` });
  const grade = `ZZ ${code} B`;
  const material = await rpc<{ id: number }>(request, "createMaterial", { grade });
  await rpc(request, "upsertSupplierMaterial", {
    materialId: material.id,
    supplierCode: code,
    bands: [
      { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
      { fromFt2: 5000, toFt2: 99999, pricePerMsf: 80 },
    ],
    reason: "ZZ first list",
  });

  await page.goto(`/setup/supplier-prices?supplier=${code}`);
  await expect(page.getByRole("heading", { name: "New change" })).toBeVisible();
  await page.getByLabel("%", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText(`1 grade of ZZ Board Mill ${code} will change.`)).toBeVisible();
  const changes = page.getByRole("region", { name: "Price changes" });
  await expect(changes).toContainText(grade);
  await expect(changes).toContainText("110");
  await expect(changes).toContainText("88");

  await page.getByLabel("Reason").fill("ZZ supplier letter");
  await page.getByRole("button", { name: "Apply change" }).click();
  await expect(page.getByText(`Changed 1 grade for ZZ Board Mill ${code}`)).toBeVisible();

  // The history shows the grades the change moved, before and after.
  const history = page.getByRole("region", { name: "Price history" });
  await expect(history).toContainText(grade);
  await expect(history).toContainText("ZZ supplier letter");
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(history).toContainText("ZZ first list");
});

test("recosts the items on a machine and lists the recost", async ({ page, request }) => {
  const code = testCode();
  const customer = `ZZ${code.slice(-6)}`;
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Recost ${customer}` });
  const machine = `ZZ${code.slice(-4)}`;
  await rpc(request, "createMachine", { code: machine, description: "ZZ recost press" });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: `ZZ recost ${customer}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
    blankWidth16ths: 293,
    blankLength16ths: 736,
  });
  await rpc(request, "setSpecRoute", {
    specNo: spec.specNo,
    route: [{ seq: 10, machineCode: machine }],
  });
  const seeded = await rpc<{ quoteType: string; inputs: Record<string, unknown> }>(
    request,
    "getSpecCosting",
    { specNo: spec.specNo },
  );
  await rpc(request, "costSpec", {
    specNo: spec.specNo,
    quoteType: seeded.quoteType,
    inputs: { ...seeded.inputs, msfOverride: 100, columns: { mode: "qty", values: [1000] } },
  });

  await page.goto(`/specs/recost?machine=${machine}`);
  await expect(page.getByRole("heading", { name: "What to recost" })).toBeVisible();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("1 item can be recosted.")).toBeVisible();
  const items = page.getByRole("region", { name: "Items to recost" });
  await expect(items).toContainText(spec.specNo);
  await expect(page.getByRole("checkbox", { name: `Recost ${spec.specNo}` })).toBeChecked();

  await page.getByLabel("Reason").fill("ZZ rates reviewed");
  await page.getByRole("button", { name: "Recost 1 item" }).click();
  await expect(page.getByText("Recosted 1 item")).toBeVisible();
  await expect(page.getByRole("region", { name: "Recosted items" })).toContainText(spec.specNo);
  await expect(
    page.getByRole("row").filter({ hasText: "ZZ rates reviewed" }).first(),
  ).toBeVisible();
});

test("deletes an unused item for good and refuses one that is unknown", async ({
  page,
  request,
}) => {
  const code = testCode();
  const customer = `ZZ${code.slice(-6)}`;
  await rpc(request, "createCustomer", { code: customer, name: `ZZ Delete ${customer}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: customer,
    description: `ZZ delete ${customer}`,
    length16ths: 192,
    width16ths: 160,
    depth16ths: 128,
  });

  await page.goto("/specs");
  await page.getByRole("button", { name: "Delete items" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete items" });
  await dialog.getByLabel("Item numbers").fill(`${spec.specNo} ZZNOSUCH1`);
  await dialog.getByRole("button", { name: "Check" }).click();
  const table = dialog.getByRole("table", { name: "Items to delete" });
  await expect(table.getByRole("row").filter({ hasText: spec.specNo })).toContainText(
    "Yes, 1 version",
  );
  await expect(table.getByRole("row").filter({ hasText: "ZZNOSUCH1" })).toContainText(
    "No such item",
  );
  await dialog.getByLabel("Reason").fill("ZZ entered twice");
  await dialog.getByRole("button", { name: "Delete 1 item" }).click();
  await expect(page.getByText("Deleted 1 item")).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Delete items" }).click();
  const again = page.getByRole("dialog", { name: "Delete items" });
  await again.getByText("Deletion log", { exact: true }).click();
  await expect(again.getByRole("list", { name: "Deletion log" })).toContainText(spec.specNo);
  await expect(again.getByRole("list", { name: "Deletion log" })).toContainText("ZZ entered twice");
});
