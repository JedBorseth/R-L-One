import type { CustomerCode } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  loggingMailer,
  Mailer,
  type MailerService,
  MailFailed,
  type MailMessage,
} from "../src/mail/Mailer.ts";
import {
  deliveryAddress,
  newItem,
  purchaseOrder,
  readyToShip,
  salesOrder,
  shipLines,
} from "./records.ts";
import { type Columns, fixtures, insert, rpc, sql, zz } from "./support.ts";

/** What tests of invoices, emails and the office's lists need first, as `records.ts` is for the rest. */

/** A mailer with no network: each test says what it does, and `reset` after the test puts it back. */
export const standInMailer = () => {
  let mailer: MailerService = loggingMailer;
  return {
    layer: Layer.succeed(Mailer, {
      send: (message: MailMessage) => Effect.suspend(() => mailer.send(message)),
    }),
    /** From now on it takes every message, and keeps it in the list this gives. */
    capturing: () => {
      const sent: Array<MailMessage> = [];
      mailer = {
        send: (message) =>
          Effect.sync(() => {
            sent.push(message);
            return { outcome: "sent", sentTo: [...message.to], withheld: [], detail: "" } as const;
          }),
      };
      return sent;
    },
    /** From now on every message fails. */
    failing: (message: string) => {
      mailer = { send: () => Effect.fail(new MailFailed({ message })) };
    },
    reset: Effect.ensuring(
      Effect.sync(() => {
        mailer = loggingMailer;
      }),
    ),
  };
};

/** A small text file kept with a record, such as `attach({ poNo }, "zz.txt")`; gives its id. */
export const attach = (to: Columns, fileName: string, columns: Columns = {}) =>
  insert("attachments", {
    fileName,
    contentType: "text/plain",
    sizeBytes: 4,
    content: new Uint8Array([3, 3, 3, 3]),
    uploadedAt: new Date(),
    ...to,
    ...columns,
  });

/** A new customer's order of one line (as `salesOrder` has it), which goes to a place of theirs. */
export const orderToSite = (
  line: Columns & { readonly quantity?: number; readonly dueOn: string },
  { address, ...item }: Parameters<typeof newItem>[0] & { readonly address?: Columns } = {},
) =>
  Effect.gen(function* () {
    const { customerCode, ...made } = yield* newItem(item);
    const addressId = yield* deliveryAddress(customerCode, 1, address);
    const order = { deliveryAddressId: addressId };
    const { orderNo, lineId } = yield* salesOrder(
      customerCode,
      [{ partId: made.partId, ...line }],
      order,
    );
    const { quantity = 100, dueOn } = line;
    const code = customerCode as CustomerCode;
    return { ...made, customerCode: code, orderNo, lineId, addressId, quantity, dueOn };
  });
type OrderToSite = Effect.Success<ReturnType<typeof orderToSite>>;

/** The PO that buys all of an order line, from a new supplier, who delivers it to them or to us. */
export const boughtFor = (
  { orderNo, addressId, ...line }: OrderToSite,
  deliverTo: "customer" | "company" = "customer",
  dueOn = line.dueOn,
) =>
  Effect.gen(function* () {
    const supplierCode = yield* fixtures.supplier();
    const { poNo, lineId } = yield* purchaseOrder(
      supplierCode,
      [{ partId: line.partId, quantity: line.quantity, salesOrderLineId: line.lineId, dueOn }],
      {
        type: "back_to_back",
        category: "bought_in",
        deliverTo,
        customerDeliveryAddressId: deliverTo === "customer" ? addressId : null,
        salesOrderNo: orderNo,
      },
    );
    return { poNo, poLineId: lineId, supplierCode };
  });

/** Receives so many of a PO's first line, in one delivery. */
export const receive = (
  po: { readonly poNo: number; readonly lines: ReadonlyArray<{ readonly id: number }> },
  quantity: number,
  more: Partial<Parameters<typeof rpc.receiveGoods>[0]["lines"][number]> = {},
) => rpc.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity, ...more }] });

/** A customer charged so many percent of tax, and the code it is charged by. */
export const taxedCustomer = (ratePct: number, columns: Columns = {}) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode, ...columns });
    return { customerCode, taxCode };
  });

type Invoice = Parameters<typeof rpc.createManualInvoice>[0];

/** A manual invoice, still pending. `issuedInvoice` gives one that is issued. */
export const draftInvoice = (
  customerCode: string,
  lines: Invoice["lines"],
  more: Partial<Invoice> = {},
) => rpc.createManualInvoice({ customerCode, lines, ...more });

/** Ships the whole of a customer's new order of one line, at a cost of 1.00 each; its invoice is pending. */
export const shipped = (
  customerCode: string,
  line: NonNullable<Parameters<typeof readyToShip>[0]>[number],
  more: Parameters<typeof readyToShip>[1] = {},
) =>
  Effect.gen(function* () {
    const sold = { orderType: "sales_only", ...line };
    const order = yield* readyToShip([sold], { customerCode, unitCost: 1, ...more });
    const bol = yield* shipLines(customerCode, [[order.lineId, line.quantity ?? 100]]);
    return { ...order, despatchNo: bol.despatchNo, invoiceNo: bol.invoiceNo! };
  });

type PurchaseOrder = Parameters<typeof rpc.createPurchaseOrder>[0];

/** A sundry PO as staff raise it: two rolls of tape, unless given other lines. */
export const sundryPo = (
  supplierCode: string,
  lines: NonNullable<PurchaseOrder["lines"]> = [{ description: "ZZ tape", quantity: 2 }],
  more: Partial<PurchaseOrder> = {},
) => rpc.createPurchaseOrder({ type: "sundry", supplierCode, lines, ...more });

/** Sets how many Canadian dollars a US dollar sells at. Company-wide: for a rolled-back test. */
export const setUsdSell = (rate: number) => sql`
  INSERT INTO quoting_settings (id, value) VALUES (1, jsonb_build_object('usdSell', ${rate}::float8))
  ON CONFLICT (id) DO UPDATE
  SET value = quoting_settings.value || jsonb_build_object('usdSell', ${rate}::float8)
`;
