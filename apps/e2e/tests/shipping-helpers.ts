import type { Locator, Page } from "@playwright/test";
import type { Rpc } from "./fixtures.ts";
import { newJob } from "./print-helpers.ts";
import { newTaxCode } from "./records.ts";
import { openDialog } from "./screen.ts";

/** The customer's order lines that can ship, and those waiting for stock. */
export const linesToShip = (rpc: Rpc, customerCode: string) =>
  rpc.listDespatchableLines({ customerCode, includeWithoutStock: true });

/**
 * A job's order line for 1,000 at 1.50, due in 10 days, with `stock` of it booked to stock. `line`
 * is the line as Shipping lists it, `ref` how it names it.
 */
export async function readyToShip(rpc: Rpc, stock = 1000, design: Record<string, unknown> = {}) {
  const job = await newJob(rpc, design);
  if (stock > 0) await rpc.bookToStock({ woNo: job.woNo, quantity: stock });
  const [line] = await linesToShip(rpc, job.code);
  if (!line) throw new Error("the job's order line is not ready to ship");
  return { ...job, line };
}

/** Ships `quantity` of one order line; `more` is the rest of the BOL. Returns the BOL. */
export const shipLine = (
  rpc: Rpc,
  customerCode: string,
  salesOrderLineId: number,
  quantity: number,
  more: Omit<Parameters<Rpc["createDespatch"]>[0], "customerCode" | "lines"> = {},
) => rpc.createDespatch({ customerCode, ...more, lines: [{ salesOrderLineId, quantity }] });

/**
 * `quantity` of a job's 1,000 shipped. Its invoice carries no tax: with no tax code it could not be
 * issued. `bolLineId` is the line of the BOL.
 */
export async function shippedJob(rpc: Rpc, quantity = 600) {
  const job = await readyToShip(rpc);
  await rpc.updateCustomer({ code: job.code, taxCode: (await newTaxCode(rpc, 0)).code });
  const bol = await shipLine(rpc, job.code, job.lineId, quantity);
  const { despatchNo, invoiceNo, lines } = bol;
  return { ...job, despatchNo, invoiceNo, bolLineId: lines[0]!.id };
}

/** What is asked of line `ref` when less than is left of it ships: nothing is picked for you. */
export const restChoice = (dialog: Locator, ref: string) =>
  dialog.getByRole("radiogroup", { name: new RegExp(`line ${ref} ships short$`) });

/** Says the rest of line `ref` will follow, so the line stays open. */
export const restFollows = (dialog: Locator, ref: string) =>
  restChoice(dialog, ref)
    .getByRole("radio", { name: /^The rest will follow/ })
    .click();

/** Ticks these lines of a customer on the Shipping page and opens Create BOL for them. */
export async function createShipment(page: Page, code: string, ...refs: ReadonlyArray<string>) {
  await page.goto("/despatch");
  await page.getByPlaceholder("Search lines…").fill(code);
  for (const ref of refs) {
    await page.getByRole("checkbox", { name: `Select line ${ref}` }).check({ timeout: 30_000 });
  }
  return openDialog(page, "Create shipment…", "Create BOL");
}
