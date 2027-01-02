import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import { HandCoinsIcon, MoreHorizontalIcon, UserRoundPenIcon, XCircleIcon } from "lucide-react";
import { useState } from "react";
import { ClearHoldButton, PriceHoldDialog, PriceHoldNotice } from "@/components/app/price-hold";
import { KeepOpen } from "@/components/keep-open";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { invoicesKey } from "@/rpc/invoices";
import { salesOrdersKey, setOrderPriceHoldAtom } from "@/rpc/orders";

const CancelOrderDialog = openedLater(() =>
  import("@/components/orders/cancel-order-dialog").then((m) => m.CancelOrderDialog),
);
const ChangeCustomerDialog = openedLater(() =>
  import("@/components/orders/change-customer-dialog").then((m) => m.ChangeCustomerDialog),
);

/** An order's hold shows on its invoices too, so both refetch. */
const useSetHold = (orderNo: number) => {
  const set = useAtomSet(setOrderPriceHoldAtom, { mode: "promiseExit" });
  return (reason: string | null) =>
    set({ payload: { orderNo, reason }, reactivityKeys: [salesOrdersKey, invoicesKey] });
};

/** Why the order's customer can't change any more; null while it can. */
const customerFixed = (order: SalesOrder) => {
  const live = order.lines.filter((l) => l.status !== "cancelled");
  if (live.some((l) => l.despatchedQty > 0)) return "Part shipped: can't change customer";
  if (order.pendingInvoiceNos.length > 0 || live.some((l) => l.billedAheadQty > 0)) {
    return "Invoiced: can't change customer";
  }
  return null;
};

/** What can be done to an order as a whole: change its customer, hold it, cancel it. */
export function OrderActions({ order }: { readonly order: SalesOrder }) {
  const { canCall } = useAccess();
  const [dialog, setDialog] = useState<"customer" | "hold" | "cancel" | null>(null);
  const setHold = useSetHold(order.orderNo);
  const open = order.status === "open";
  const mayChange = open && canCall("changeOrderCustomer");
  const mayHold =
    order.status !== "cancelled" && order.priceHold === null && canCall("setOrderPriceHold");
  const mayCancel = open && canCall("cancelSalesOrder");
  if (!mayChange && !mayHold && !mayCancel && dialog === null) return null;
  const fixed = customerFixed(order);
  const show = (which: NonNullable<typeof dialog>) => ({
    open: dialog === which,
    onOpenChange: (next: boolean) => setDialog(next ? which : null),
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" aria-label="More order actions">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {mayChange && (
            <DropdownMenuItem disabled={fixed !== null} onSelect={() => setDialog("customer")}>
              <UserRoundPenIcon />
              {fixed ?? "Change customer…"}
            </DropdownMenuItem>
          )}
          {mayHold && (
            <DropdownMenuItem onSelect={() => setDialog("hold")}>
              <HandCoinsIcon />
              Hold for a price dispute…
            </DropdownMenuItem>
          )}
          {mayCancel && (
            <>
              {(mayChange || mayHold) && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("cancel")}>
                <XCircleIcon />
                Cancel order…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <KeepOpen when={mayChange && fixed === null} open={dialog === "customer"}>
        <ChangeCustomerDialog order={order} {...show("customer")} />
      </KeepOpen>
      <KeepOpen when={mayHold} open={dialog === "hold"}>
        <PriceHoldDialog
          title={`Hold order ${order.orderNo} for a price dispute`}
          hold={setHold}
          {...show("hold")}
        >
          None of its invoices can be issued until the hold is cleared. Production and shipping
          carry on.
        </PriceHoldDialog>
      </KeepOpen>
      <KeepOpen when={mayCancel} open={dialog === "cancel"}>
        <CancelOrderDialog order={order} {...show("cancel")} />
      </KeepOpen>
    </>
  );
}

/** The order is on a price hold: why, and the button that clears it. */
export function OrderPriceHoldNotice({ order }: { readonly order: SalesOrder }) {
  const { canCall } = useAccess();
  const setHold = useSetHold(order.orderNo);
  if (order.priceHold === null) return null;
  return (
    <PriceHoldNotice
      hold={order.priceHold}
      action={canCall("setOrderPriceHold") && <ClearHoldButton clear={() => setHold(null)} />}
    >
      Its invoices can't be issued until the hold is cleared; goods still ship.
    </PriceHoldNotice>
  );
}
