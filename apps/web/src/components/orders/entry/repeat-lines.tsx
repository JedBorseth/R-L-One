import { useAtomValue } from "@effect/atom-react";
import type { OrderItem, SalesOrder, SalesOrderLine } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useMemo, useRef } from "react";
import { useDeliveryAddresses } from "@/components/orders/delivery-address-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { orderItemsQuery } from "@/rpc/order-entry";
import { salesOrderQuery } from "@/rpc/orders";
import type { LineDraft } from "./line-draft";

/**
 * "Repeat order" (docs/sales.md): starts a new order from the lines of an earlier one. Each line
 * comes with its item, quantity, order type, description, ship-to and instructions (exact
 * quantity, disposable pallets, V on flats); the price is today's, the
 * due date is proposed afresh, and the PO is the new order's own, so neither is copied.
 */

/** The lines to repeat: those picked (`"1,3"`), else every line not cancelled. */
export const linesToRepeat = (
  order: Pick<SalesOrder, "lines">,
  picked: string | undefined,
): ReadonlyArray<SalesOrderLine> => {
  const nos = new Set((picked ?? "").split(",").map(Number).filter(Boolean));
  return order.lines.filter((l) => (nos.size > 0 ? nos.has(l.lineNo) : l.status !== "cancelled"));
};

/** What of `line` the new one starts with; its ship-to only while that address is in use. */
export const repeatedDraft = (
  line: SalesOrderLine,
  activeAddressIds: ReadonlySet<number>,
): Partial<LineDraft> => {
  const shipTo = line.shipTo?.deliveryAddressId;
  return {
    quantity: String(line.quantity),
    ...(line.orderType === "bought_in" || line.orderType === "stock"
      ? {}
      : { orderType: line.orderType }),
    ...(line.description ? { description: line.description } : {}),
    ...(line.exactQty ? { exactQty: true } : {}),
    ...(line.disposablePallets ? { disposablePallets: true } : {}),
    ...(line.vOnFlats ? { vOnFlats: true } : {}),
    ...(shipTo !== undefined && (shipTo === null || activeAddressIds.has(shipTo))
      ? { deliveryAddressId: shipTo }
      : {}),
  };
};

/** Puts the picked lines of `orderNo` on the new order, once, and says which it could not. */
export function RepeatLines({
  code,
  orderNo,
  lineNos,
  onLine,
  onShipTo,
}: {
  readonly code: string;
  readonly orderNo: number;
  readonly lineNos: string | undefined;
  readonly onLine: (item: OrderItem, draft: Partial<LineDraft>) => void;
  /** The repeated order's ship-to, when it is still in use. */
  readonly onShipTo: (deliveryAddressId: number | null) => void;
}) {
  const seesAddresses = useAccess().canCall("listDeliveryAddresses");
  const addresses = useDeliveryAddresses(code);
  const atom = useMemo(
    () =>
      Atom.readable((get) => {
        const order = get(salesOrderQuery(orderNo));
        if (!AsyncResult.isSuccess(order)) return { order, items: null };
        const lines = linesToRepeat(order.value, lineNos);
        const specNos = [...new Set(lines.flatMap((l) => (l.specNo === null ? [] : [l.specNo])))];
        const answers = specNos.map((specNo) => ({
          specNo,
          result: get(orderItemsQuery({ customerCode: code, specNo })),
        }));
        if (answers.some((a) => AsyncResult.isFailure(a.result))) return { order, items: "failed" };
        const items = new Map<string, OrderItem>();
        for (const { specNo, result } of answers) {
          if (!AsyncResult.isSuccess(result)) return { order, items: null };
          if (result.value[0]) items.set(specNo, result.value[0]);
        }
        return { order, items };
      }),
    [code, orderNo, lineNos],
  );
  const { order, items } = useAtomValue(atom);
  const repeated = AsyncResult.isSuccess(order) ? order.value : null;
  const otherCustomer = repeated !== null && repeated.customerCode !== code;
  const ready =
    repeated !== null &&
    !otherCustomer &&
    items instanceof Map &&
    (!seesAddresses || addresses !== undefined);
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const active = new Set((addresses ?? []).filter((a) => a.active).map((a) => a.id));
    if (repeated.deliveryAddressId === null || active.has(repeated.deliveryAddressId)) {
      onShipTo(repeated.deliveryAddressId);
    }
    for (const line of linesToRepeat(repeated, lineNos)) {
      const item = line.specNo === null ? undefined : items.get(line.specNo);
      if (item) onLine(item, repeatedDraft(line, active));
    }
  }, [ready, repeated, items, addresses, lineNos, onLine, onShipTo]);

  if (AsyncResult.isFailure(order) || items === "failed" || otherCustomer) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {otherCustomer
          ? `Order ${orderNo} is another customer's, so its lines can't be repeated here.`
          : `Order ${orderNo} couldn't be loaded, so nothing has been copied from it. Add the lines yourself, or reload the page.`}
      </p>
    );
  }
  if (!ready) return <Skeleton className="h-6 w-80" />;
  const missing = linesToRepeat(repeated, lineNos).filter(
    (l) => l.specNo === null || !items.has(l.specNo),
  );
  return (
    <div role="note" className="text-muted-foreground grid gap-1 text-sm" data-testid="repeat-of">
      <p>
        Repeats{" "}
        <Link
          to="/orders/$orderNo"
          params={{ orderNo: String(orderNo) }}
          target="_blank"
          className="text-brand underline-offset-4 hover:underline"
        >
          order {orderNo}
        </Link>{" "}
        at today's prices. Check each quantity and due date.
      </p>
      {missing.length > 0 && (
        <p className="text-warning-ink">
          Not copied, because the item has no approved or live version:{" "}
          {missing.map((l) => `line ${l.lineNo} (${l.partNo})`).join(", ")}.
        </p>
      )}
    </div>
  );
}
