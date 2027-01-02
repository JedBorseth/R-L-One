import { expect, type Locator } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { testCode } from "./test-codes.ts";

/** What most tests need on file first, and the press that ends most dialogs. Made-up ZZ data only. */

/** The size of a box, 18.3125 x 12.5 x 10.5 in: what a new item is given when its size doesn't matter. */
export const CARTON = { length16ths: 293, width16ths: 200, depth16ths: 168 };

type Sent<Name extends keyof Rpc> = Parameters<Rpc[Name]>[0];

/** A customer called `name` and its code. Returns the code. */
export async function customerNamed(
  rpc: Rpc,
  name: string,
  more: Partial<Sent<"createCustomer">> = {},
) {
  const code = testCode();
  await rpc.createCustomer({ code, name: `${name} ${code}`, ...more });
  return code;
}

/** A code of Setup > Codes, such as an operator, a carrier or a tax code. */
export const addCode = (
  rpc: Rpc,
  kind: string,
  code: string,
  description: string,
  attributes?: Sent<"upsertReferenceCode">["attributes"],
) => rpc.upsertReferenceCode({ kind, code, description, ...(attributes && { attributes }) });

/** Prices an item at `breaks` and approves it, so it can be ordered. */
export async function priceAndApprove(
  rpc: Rpc,
  specNo: string,
  breaks: Sent<"setSpecQtyBreaks">["breaks"],
) {
  await rpc.setSpecQtyBreaks({ specNo, breaks });
  await rpc.setSpecStatus({ specNo, status: "approved" });
}

/** Orders `quantity` of an item for `dueIn` days from today. `woNo` is the job its line raised. */
export async function orderItem(
  rpc: Rpc,
  specNo: string,
  quantity: number,
  {
    dueIn,
    ...more
  }: { dueIn: number } & Omit<Sent<"createOrderFromSpec">, "specNo" | "quantity" | "dueOn">,
) {
  const dueOn = businessDaysFromToday(dueIn);
  const made = await rpc.createOrderFromSpec({ specNo, quantity, dueOn, ...more });
  return {
    ...made,
    get woNo() {
      if (made.line.worksOrderNo === null) throw new Error("the order line raised no works order");
      return made.line.worksOrderNo;
    },
  };
}

/** Presses the button of a dialog that ends it, and waits until the dialog is gone. */
export async function closeWith(dialog: Locator, button: string | RegExp) {
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toBeHidden();
}
