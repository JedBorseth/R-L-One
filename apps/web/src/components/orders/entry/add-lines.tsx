import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { DiscardChangesDialog } from "@/components/confirm";
import { addressLabel, useDeliveryAddresses } from "@/components/orders/delivery-address-select";
import { OtherLines } from "@/components/orders/other-lines";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { useReportEditing } from "@/lib/editing";
import { todayIso } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { useLongForm } from "@/lib/long-form";
import { addSalesOrderLinesAtom, orderEntryKeys } from "@/rpc/order-entry";
import { LinesEditor } from "./lines-editor";
import { sharedDueDate } from "./shared-due-date";
import { useEntryLines } from "./use-entry-lines";

/**
 * Lines added to an open order, under its own on the order's page: entered and priced as on a new
 * one, for the order's customer PO and ship-to, and due when the rest of it is. `onClose` once
 * they are saved, or given up.
 */
export function AddLines({
  order,
  onClose,
}: {
  readonly order: SalesOrder;
  readonly onClose: () => void;
}) {
  const [dueOn] = useState(() => sharedDueDate(order.lines, todayIso()));
  const entry = useEntryLines(undefined, { requiredBy: dueOn });
  const add = useAtomSet(addSalesOrderLinesAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const longForm = useLongForm(pending);
  const [repriceOthers, setRepriceOthers] = useState(true);
  const [discarding, setDiscarding] = useState(false);
  const address = useDeliveryAddresses(order.customerCode)?.find(
    (a) => a.id === order.deliveryAddressId,
  );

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
      onClose();
    } else {
      entry.fail(exit);
    }
  };

  useReportEditing(entry.dirty);
  useHoldLiveUpdates(entry.dirty);
  return (
    <form
      {...longForm}
      noValidate
      aria-label="Add lines"
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) void save();
      }}
    >
      <LinesEditor
        entry={entry}
        title="New lines"
        description={`${order.customerPo ? `Customer PO ${order.customerPo}` : "No customer PO on the order"} · Deliver to ${address ? addressLabel(address) : "the account address"}`}
        customerCode={order.customerCode}
        currency={order}
        orderNo={order.orderNo}
        deliveryAddressId={order.deliveryAddressId}
        orderDate={order.orderDate}
        orderPo={order.customerPo}
        focusBlank
        firstNumber={Math.max(0, ...order.lines.map((l) => l.lineNo)) + 1}
        taken={order.lines.filter((l) => l.status !== "cancelled").map((l) => l.partNo)}
        notice={
          <OtherLines
            lines={entry.otherLines}
            currency={order}
            reprice={repriceOthers}
            onReprice={setRepriceOthers}
          />
        }
        pending={pending}
        saveLabel="Add to order"
        onCancel={() => (entry.dirty ? setDiscarding(true) : onClose())}
      />
      <DiscardChangesDialog open={discarding} onOpenChange={setDiscarding} onDiscard={onClose} />
      <LeaveGuard
        shouldBlock={() => entry.dirty}
        description="These lines have not been added to the order. Leaving now throws them away."
      />
    </form>
  );
}
