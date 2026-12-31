import { useAtomValue } from "@effect/atom-react";
import type { DespatchableLine } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TruckIcon } from "lucide-react";
import { NextStep } from "@/components/app/next-step";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger, todayIso } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { orderDespatchableLinesAtom } from "@/rpc/orders";
import { buildReadyRows, draftLabel, isStopped, readyTotals, shipTogether } from "./model";

/** What an order could ship now. */
export interface ReadyToShip {
  readonly orderNo: number;
  /** Order lines with something ready. */
  readonly lines: number;
  /** What is ready, each pallet counted once; 0 when what is in stock is promised (`promised`). */
  readonly quantity: number;
  /** With nothing ready: what is in stock, but promised to deliveries due first. */
  readonly promised: number;
  /** All of it goes from the supplier straight to the customer: none of it is our stock. */
  readonly direct: boolean;
  /** The account is on stop with no credit override, so shipping is refused. */
  readonly onStop: boolean;
  /** The customer pays for the order before it ships, and no payment is recorded. */
  readonly unpaid: boolean;
  /** Of an unpaid order, some is paid. */
  readonly partPaid: boolean;
  /** The one open draft note every ready line is on already, if there is one. */
  readonly draftNo: number | null;
}

/** What `lines`, an order's despatchable lines, could ship now; null for nothing in stock. */
export const readyToShip = (
  orderNo: number,
  lines: ReadonlyArray<DespatchableLine>,
  today: string,
): ReadyToShip | null => {
  const inStock = buildReadyRows(lines, undefined, today, () => false).filter((r) => r.shipQty > 0);
  if (inStock.length === 0) return null;
  const ready = inStock.filter((r) => r.readyQty > 0);
  const quantity = readyTotals(ready).quantity;
  const shown = ready.length > 0 ? ready : inStock;
  const drafts = new Set(shown.map((r) => r.line.draftNo));
  const [draftNo] = drafts;
  return {
    orderNo,
    lines: new Set(ready.map((r) => r.line.salesOrderLineId)).size,
    quantity,
    promised: quantity > 0 ? 0 : shipTogether(inStock).reduce((sum, q) => sum + q, 0),
    direct: shown.every((r) => r.dropShip),
    onStop: lines.some(isStopped),
    unpaid: lines.some((line) => line.prepaymentDue),
    partPaid: lines.some((line) => line.partPaid),
    draftNo: drafts.size === 1 ? (draftNo ?? null) : null,
  };
};

/**
 * What order `orderNo` could ship now; null for nothing, while loading, and for staff who
 * can't see shipping. With `woNo`, only from that job's own pallets.
 */
export const useReadyToShip = (orderNo: number | null, woNo?: number): ReadyToShip | null => {
  const allowed = useAccess().canCall("pageDespatchableLines") && orderNo !== null;
  const result = useAtomValue(queryIf(allowed, () => orderDespatchableLinesAtom(orderNo ?? 0)));
  const lines = AsyncResult.isSuccess(result) ? result.value : null;
  if (lines === null || orderNo === null) return null;
  return readyToShip(
    orderNo,
    woNo === undefined
      ? lines
      : lines.filter((line) => line.worksOrderNo === woNo && line.allocatedStock > 0),
    todayIso(),
  );
};

/** Goes to Shipping with the order's ready lines picked, or to the draft note they are on. */
function ShipOrderButton({ ready, main }: { readonly ready: ReadyToShip; readonly main: boolean }) {
  return (
    <Button size="sm" variant={main ? "default" : "outline"} asChild>
      {ready.draftNo === null ? (
        <Link to="/despatch" search={{ order: ready.orderNo }}>
          <TruckIcon />
          Ship this order
        </Link>
      ) : (
        <Link to="/despatches/drafts/$draftNo" params={{ draftNo: String(ready.draftNo) }}>
          <TruckIcon />
          Open draft {draftLabel(ready.draftNo)}
        </Link>
      )}
    </Button>
  );
}

/** "1,000 ready to ship", with the way to ship it for those who create BOLs. */
export function ReadyToShipStep({
  ready,
  main = true,
}: {
  readonly ready: ReadyToShip;
  /** False while something else on the page comes first. */
  readonly main?: boolean;
}) {
  const mayShip = useAccess().canCall("createDespatch") && !ready.onStop && !ready.unpaid;
  if (ready.quantity === 0) {
    return (
      <NextStep icon={TruckIcon} action={mayShip && <ShipOrderButton ready={ready} main={false} />}>
        <span className="font-medium">{formatInteger(ready.promised)} in stock</span>, but promised
        to orders due first.
      </NextStep>
    );
  }
  return (
    <NextStep icon={TruckIcon} action={mayShip && <ShipOrderButton ready={ready} main={main} />}>
      <span className="font-medium">
        {formatInteger(ready.quantity)}{" "}
        {ready.direct ? "to ship direct from the supplier" : "ready to ship"}
      </span>
      {ready.lines > 1 && ` on ${ready.lines} lines`}
      {ready.onStop
        ? ", but the customer is on stop, so it can't ship."
        : ready.unpaid
          ? ready.partPaid
            ? ", once the rest of the customer's payment is recorded."
            : ", once the customer's payment is recorded."
          : ready.draftNo === null
            ? "."
            : `, on draft note ${draftLabel(ready.draftNo)}.`}
    </NextStep>
  );
}
