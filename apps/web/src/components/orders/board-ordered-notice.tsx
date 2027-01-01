import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrderBookLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { BoardPricesButton } from "@/components/purchasing/board-prices-button";
import { isUnpriced } from "@/components/purchasing/po-wording";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoneyIn } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { boardLinesForOrderAtom } from "@/rpc/purchasing";

/**
 * The board on order for a sales order's jobs, as "Order the board now" raised it: nobody types
 * its price, so it is said here, and a line with none is never left in silence. `onlyUnpriced`
 * is for the order's own page, where the priced ones are on its jobs already. Nothing for staff
 * who can't see costs.
 */
export function BoardOrderedNotice({
  orderNo,
  onlyUnpriced = false,
}: {
  readonly orderNo: number;
  readonly onlyUnpriced?: boolean;
}) {
  const { can, canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listPurchaseOrderLines") && can("costs.view"), () =>
      boardLinesForOrderAtom(orderNo),
    ),
  );
  const lines = (AsyncResult.isSuccess(result) ? (result.value ?? []) : []).filter(
    (l) =>
      l.partId !== null &&
      l.priceBasis === "per_msf" &&
      (l.status === "open" || l.status === "part_received"),
  );
  const unpriced = lines.filter(isUnpriced);
  const priced = onlyUnpriced ? [] : lines.filter((l) => !isUnpriced(l));
  return (
    <>
      {priced.length > 0 && (
        <div
          role="status"
          className="bg-info-soft text-info-ink grid gap-1 rounded-lg px-4 py-3 text-sm"
        >
          {priced.map((l) => (
            <p key={l.id}>
              <Ordered line={l} /> at {formatMoneyIn(l.price ?? 0, l)} per MSF.
            </p>
          ))}
        </div>
      )}
      {unpriced.length > 0 && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-4 py-3 text-sm"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <div className="grid gap-1">
            {unpriced.map((l) => (
              <p key={l.id}>
                <Ordered line={l} /> with no price: none is on file and none was paid them before.
                The PO prints "Price to be confirmed" until you open it and set one.
              </p>
            ))}
            <BoardPricesButton />
          </div>
        </div>
      )}
    </>
  );
}

function Ordered({ line: l }: { readonly line: PurchaseOrderBookLine }) {
  return (
    <>
      Board{" "}
      {l.worksOrderNo !== null && (
        <>
          for job <JobLink woNo={l.worksOrderNo} />{" "}
        </>
      )}
      is on <PurchaseOrderLink poNo={l.poNo}>PO {l.poNo}</PurchaseOrderLink> to {l.supplierName}:{" "}
      {formatInteger(l.quantity)} sheets
    </>
  );
}
