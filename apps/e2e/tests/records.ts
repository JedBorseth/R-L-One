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

/**
 * A tax code at `ratePct` (Setup > Codes), for accounts that must have one: new customers and
 * converted prospects. Returns its code and the label the selects show.
 */
export async function newTaxCode(rpc: Rpc, ratePct = 5) {
  const code = testCode("TX", 10);
  const description = `ZZ tax ${ratePct}%`;
  await addCode(rpc, "tax_code", code, description, { ratePct });
  return { code, label: `${code} · ${description}` };
}

/** A customer called `name` with a tax code of its own, so its invoices can be issued. */
export async function taxedCustomer(
  rpc: Rpc,
  name: string,
  { ratePct = 0, ...more }: { ratePct?: number } & Partial<Sent<"createCustomer">> = {},
) {
  const tax = await newTaxCode(rpc, ratePct);
  const code = await customerNamed(rpc, name, { taxCode: tax.code, ...more });
  return { code, name: `${name} ${code}`, tax };
}

/** Prices an item at `breaks` and approves it, so it can be ordered. */
export async function priceAndApprove(
  rpc: Rpc,
  specNo: string,
  breaks: Sent<"setSpecQtyBreaks">["breaks"],
) {
  await rpc.setSpecQtyBreaks({ specNo, breaks });
  await rpc.setSpecStatus({ specNo, status: "approved" });
}

type Item = Omit<Sent<"createSpec">, "customerCode" | "description">;
type Breaks = Sent<"setSpecQtyBreaks">["breaks"];

/** An approved item of the customer's, 1.50 each from 100 unless `breaks` says otherwise. */
export async function approvedItem(
  rpc: Rpc,
  customerCode: string,
  description: string,
  {
    breaks = [{ quantity: 100, priceEach: 1.5 }],
    ...item
  }: { breaks?: Breaks } & Partial<Item> = {},
) {
  const { specNo } = await rpc.createSpec({ customerCode, description, ...CARTON, ...item });
  await priceAndApprove(rpc, specNo, breaks);
  return specNo;
}

/**
 * Orders `quantity` of an item for `dueOn`, or `dueIn` days from today. `lineId` is its line,
 * `woNo` the job the line raised.
 */
export async function orderItem(
  rpc: Rpc,
  specNo: string,
  quantity: number,
  {
    dueIn = 10,
    dueOn = businessDaysFromToday(dueIn),
    ...more
  }: { dueIn?: number; dueOn?: string } & Omit<
    Sent<"createOrderFromSpec">,
    "specNo" | "quantity" | "dueOn"
  > = {},
) {
  const made = await rpc.createOrderFromSpec({ specNo, quantity, dueOn, ...more });
  return {
    ...made,
    orderNo: made.order.orderNo,
    lineId: made.line.id,
    get woNo() {
      if (made.line.worksOrderNo === null) throw new Error("the order line raised no works order");
      return made.line.worksOrderNo;
    },
  };
}

/**
 * A customer called `name` with an order of one line for its one item: 1,000 at 1.50, due in 10
 * days. `woNo` is the job the line raised, `ref` how the shipping screens name the line.
 */
export async function orderedItem(
  rpc: Rpc,
  name: string,
  {
    description = `${name} carton`,
    quantity = 1000,
    price = 1.5,
    dueIn = 10,
    dueOn: due = businessDaysFromToday(dueIn),
    customerPo,
    customer = {},
    ...item
  }: {
    description?: string;
    quantity?: number;
    price?: number;
    dueIn?: number;
    dueOn?: string;
    customerPo?: string;
    customer?: Partial<Sent<"createCustomer">>;
  } & Parameters<typeof approvedItem>[3] = {},
) {
  const code = await customerNamed(rpc, name, customer);
  const specNo = await approvedItem(rpc, code, description, item);
  const po = customerPo === undefined ? {} : { customerPo };
  const made = await orderItem(rpc, specNo, quantity, { price, dueOn: due, ...po });
  const { orderNo, lineId } = made;
  const { lineNo, partId, partNo, dueOn } = made.line;
  const ref = `${orderNo}/${lineNo}`;
  return { code, specNo, orderNo, lineId, ref, partId, partNo, dueOn, woNo: made.woNo };
}

/** Puts `quantity` of a part in stock, on a pallet held for nobody. */
export const addStock = (rpc: Rpc, partId: number, quantity: number) =>
  rpc.adjustStock({
    partId,
    quantityDelta: quantity,
    reasonText: "ZZ e2e opening stock",
    confirmSharedStock: true,
  });

/** A stock sheet of a grade of its own, 30 x 60 in, with a pallet of `quantity` of them in stock. */
export async function stockSheet(
  rpc: Rpc,
  { quantity = 300, sheetCost = 1.25 }: { quantity?: number; sheetCost?: number } = {},
) {
  const grade = `${testCode()}B`;
  const material = await rpc.createMaterial({ grade, description: "ZZ e2e board" });
  const { id: partId, partNo } = await rpc.createPart({
    kind: "board",
    materialId: material.id,
    deckle16ths: 480,
    chop16ths: 960,
    sheetCost,
  });
  const pallet = await addStock(rpc, partId, quantity);
  return { partId, partNo, grade, palletId: pallet.id };
}

/** A grade (`flute` C) a mill sells at `pricePerMsf`, or with no price on file when it is null. */
export async function millGrade(
  rpc: Rpc,
  {
    pricePerMsf = 100,
    flute = "C",
    ...material
  }: { pricePerMsf?: number | null; flute?: string; fluteCode?: string } = {},
) {
  const mill = testCode("", 10);
  const millName = `ZZ Mill ${mill}`;
  await rpc.createSupplier({ code: mill, name: millName });
  const grade = `ZZ ${testCode()} ${flute}`;
  const { id } = await rpc.createMaterial({ grade, description: "ZZ e2e board", ...material });
  const price = await rpc.upsertSupplierMaterial({
    materialId: id,
    supplierCode: mill,
    bands: pricePerMsf === null ? [] : [{ fromFt2: 0, toFt2: 99999, pricePerMsf }],
  });
  return { mill, millName, grade, materialId: id, supplierMaterialId: price.id };
}

/** An item's blank of 18 5/16 x 46 in, two out across a 37 5/8 x 46 sheet: 700 take 350 sheets. */
export const TWO_OUT = {
  blankWidth16ths: 293,
  blankLength16ths: 736,
  numberOutDeckle: 2,
  trimDeckle16ths: 16,
};

/** Presses the button of a dialog that ends it, and waits until the dialog is gone. */
export async function closeWith(dialog: Locator, button: string | RegExp) {
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toBeHidden();
}
