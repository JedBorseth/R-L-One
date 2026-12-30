import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader } from "@/components/app/page";
import { CashAccountBadge } from "@/components/customers/customer-meta";
import { addressLabel, useDeliveryAddresses } from "@/components/orders/delivery-address-select";
import { OtherLines } from "@/components/orders/other-lines";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { useReportEditing } from "@/lib/editing";
import { formatDate } from "@/lib/format";
import { addSalesOrderLinesAtom, orderEntryKeys } from "@/rpc/order-entry";
import { LinesEditor } from "./lines-editor";
import { useEntryLines } from "./use-entry-lines";

/** Add lines to an open order, entered and priced as on a new one. */
export function AddLines({ order }: { readonly order: SalesOrder }) {
  const navigate = useNavigate();
  const entry = useEntryLines();
  const add = useAtomSet(addSalesOrderLinesAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [repriceOthers, setRepriceOthers] = useState(true);
  const leaving = useRef(false);
  const address = useDeliveryAddresses(order.customerCode)?.find(
    (a) => a.id === order.deliveryAddressId,
  );
  const back = () =>
    navigate({ to: "/orders/$orderNo", params: { orderNo: String(order.orderNo) } });

  const save = async () => {
    const collected = entry.collect();
    if (!collected) return;
    setPending(true);
    const exit = await add({
      payload: {
        orderNo: order.orderNo,
        ...collected,
        // Only lines that were shown: none is re-priced unseen.
        ...(entry.otherLines.length > 0 ? { repriceOtherLines: repriceOthers } : {}),
      },
      reactivityKeys: orderEntryKeys,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      const n = collected.lines.length;
      toast.success(`${n} line${n === 1 ? "" : "s"} added to order ${order.orderNo}`);
      leaving.current = true;
      await back();
    } else {
      entry.fail(exit);
    }
  };

  useReportEditing(entry.lines.length > 0);
  return (
    <Page>
      <PageHeader
        eyebrow={
          <Link
            to="/orders/$orderNo"
            params={{ orderNo: String(order.orderNo) }}
            className="hover:text-foreground"
          >
            Order {order.orderNo}
          </Link>
        }
        title="Add lines"
        description={
          <span className="flex flex-wrap items-center gap-x-1.5">
            {order.customerName}
            {order.customerCashAccount && <CashAccountBadge />}
            <span>
              · Ordered {formatDate(order.orderDate)}
              {order.customerPo && ` · PO ${order.customerPo}`}
              {` · Deliver to ${address ? addressLabel(address) : "the account address"}`}
            </span>
          </span>
        }
      />
      <form
        noValidate
        className="grid gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) void save();
        }}
      >
        <LinesEditor
          entry={entry}
          customerCode={order.customerCode}
          currencyCode={order.currencyCode}
          orderNo={order.orderNo}
          deliveryAddressId={order.deliveryAddressId}
          orderDate={order.orderDate}
          firstNumber={Math.max(0, ...order.lines.map((l) => l.lineNo)) + 1}
          taken={order.lines.filter((l) => l.status !== "cancelled").map((l) => l.partNo)}
          notice={
            <OtherLines
              lines={entry.otherLines}
              reprice={repriceOthers}
              onReprice={setRepriceOthers}
            />
          }
          pending={pending}
          saveLabel="Add to order"
          onCancel={() => void back()}
        />
        <LeaveGuard
          shouldBlock={() => !leaving.current && entry.lines.length > 0}
          description="These lines have not been added to the order. Leaving now throws them away."
        />
      </form>
    </Page>
  );
}
