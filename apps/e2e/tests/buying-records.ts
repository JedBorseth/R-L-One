import { expect, type Page } from "@playwright/test";
import { sql } from "./db.ts";
import type { Rpc } from "./fixtures.ts";
import { approvedItem, customerNamed } from "./records.ts";
import { testCode } from "./test-codes.ts";

/** Made-up suppliers, board and purchase orders for the browser tests. ZZ data only. */

/** A made-up supplier called `label` and its code; returns its code and name. */
export async function newSupplier(
  rpc: Rpc,
  label = "ZZ Mill",
  more: Partial<Parameters<Rpc["createSupplier"]>[0]> = {},
) {
  const code = testCode("", 10);
  const name = `${label} ${code}`;
  await rpc.createSupplier({ code, name, ...more });
  return { code, name };
}

/** A made-up customer's approved item (`design`), and a proposal to buy it a new die, charged at 300. */
export async function dieToOrder(rpc: Rpc, design: Parameters<typeof approvedItem>[3] = {}) {
  const code = await customerNamed(rpc, "ZZ Tooling");
  const specNo = await approvedItem(rpc, code, "ZZ die-cut tray", design);
  await sql(
    "INSERT INTO tooling_needs (kind, spec_id, charge) SELECT 'die', id, 300 FROM specs WHERE item_no = $1",
    [specNo],
  );
  return specNo;
}

/** The title of a PO's page: its number and its status. */
export const poHeading = (page: Page, poNo: number) =>
  page.getByRole("heading", { name: new RegExp(`^PO ${poNo}`) });

/** Opens a PO. */
export async function openPo(page: Page, poNo: number) {
  await page.goto(`/purchasing/${poNo}`);
  await expect(poHeading(page, poNo)).toBeVisible();
}

/** The number of the PO that opens once it is raised on screen. */
export async function raisedPo(page: Page) {
  await expect(page).toHaveURL(/\/purchasing\/\d+$/);
  const poNo = Number(new URL(page.url()).pathname.split("/").pop());
  await expect(poHeading(page, poNo)).toBeVisible();
  return poNo;
}

/** The first line of the PO on screen. */
export const poLine = (page: Page) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: "Actions for line 1" }) });
