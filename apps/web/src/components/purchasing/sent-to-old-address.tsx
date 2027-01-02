import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PrintedAddress, SentToOldAddress, SentToOldAddressInput } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { ordersSentToOldAddressAtom, sentToOldAddressLookup } from "@/rpc/purchasing";

/**
 * POs a supplier delivers straight to the customer, sent before the customer's address changed:
 * the supplier has the old one on paper, and takes the goods there unless somebody tells them.
 */

const WHAT_TO_DO = "Tell them the new address, then mark the PO as sent again.";

function WhoHasIt({ po }: { readonly po: SentToOldAddress }) {
  const opens = useAccess().canCall("getPurchaseOrder");
  return (
    <>
      {po.supplierName} has the old delivery address on{" "}
      {opens ? <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink> : `PO ${po.poNo}`}
      , sent {formatDate(po.sentAt)}.
    </>
  );
}

/** On an order's page, for as long as it is so. */
export function SentToOldAddressNotice({ orderNo }: { readonly orderNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listPurchaseOrdersSentToOldAddress"), () =>
      ordersSentToOldAddressAtom(orderNo),
    ),
  );
  const pos = AsyncResult.getOrElse(result, () => null) ?? [];
  if (pos.length === 0) return null;
  return (
    <div
      role="status"
      aria-label="Supplier has the old address"
      className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1">
        {pos.map((po) => (
          <p key={po.poNo}>
            <WhoHasIt po={po} /> {WHAT_TO_DO}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The most POs a message names; the rest are counted. */
const NAMED = 5;

/**
 * Once an address is saved: says which suppliers have the old one, until it is closed. Wait for it
 * before closing the form that saved, which takes the question with it. The save stands whatever
 * comes of it, so a failed look-up says nothing: the POs say "Changed since sent" themselves.
 */
export function useWarnOfOldAddress() {
  const { canCall } = useAccess();
  const look = useAtomSet(sentToOldAddressLookup, { mode: "promiseExit" });
  return async (which: SentToOldAddressInput) => {
    if (!canCall("listPurchaseOrdersSentToOldAddress")) return;
    const exit = await look({ payload: which });
    if (!Exit.isSuccess(exit) || exit.value.length === 0) return;
    const pos = exit.value;
    const id = toast.warning(
      pos.length === 1
        ? "A supplier has the old address"
        : `${pos.length} sent POs have the old address`,
      {
        description: (
          <div className="grid gap-1">
            {pos.slice(0, NAMED).map((po) => (
              <p key={po.poNo}>
                <WhoHasIt po={po} />
              </p>
            ))}
            {pos.length > NAMED && (
              <p>And {pos.length - NAMED} more: look for Changed since sent on Purchase orders.</p>
            )}
            <p>{WHAT_TO_DO}</p>
          </div>
        ),
        // Goods go to the wrong place if it is missed, so it waits to be closed.
        duration: Number.POSITIVE_INFINITY,
        action: { label: "OK", onClick: () => toast.dismiss(id) },
      },
    );
  };
}

/** Whether what a PO prints of an address differs: not its phone, contact or anything else. */
export const printsDifferently = (
  was: Omit<PrintedAddress, "lines" | "phone" | "contactName"> & {
    readonly addressLines: ReadonlyArray<string>;
  },
  now: typeof was,
) =>
  (["name", "city", "region", "postcode", "country"] as const).some((f) => was[f] !== now[f]) ||
  was.addressLines.join("\n") !== now.addressLines.join("\n");
