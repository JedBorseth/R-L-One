import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { BoardPricesButton } from "@/components/purchasing/board-prices-button";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { priceBooksAtom } from "@/rpc/price-books";

/** The board lines of a PO that have no price: ordered per MSF at nothing, and still open. */
const unpricedBoard = (order: PurchaseOrder) =>
  order.status === "cancelled"
    ? []
    : order.lines.filter(
        (l) => l.priceBasis === "per_msf" && l.status !== "cancelled" && l.price === 0,
      );

/**
 * Said at the top of a PO whose board has no price: which lines, and which link is missing (no
 * price book is linked to the supplier, or the one that is does not sell the grade).
 */
export function NoPriceNotice({ order }: { readonly order: PurchaseOrder }) {
  const canSeeBooks = useAccess().canCall("listPriceBooks");
  const books = useAtomValue(queryIf(canSeeBooks, () => priceBooksAtom));
  const lines = unpricedBoard(order);
  if (lines.length === 0) return null;
  const loaded = AsyncResult.isSuccess(books) ? books.value : null;
  const book = loaded?.find((b) => b.active && b.supplierCode === order.supplierCode);
  return (
    <div
      role="status"
      aria-label="No price"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-start gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {lines.length === 1
          ? `Line ${lines[0]!.lineNo} has no price per MSF.`
          : `Lines ${lines.map((l) => l.lineNo).join(", ")} have no price per MSF.`}{" "}
        {loaded === null
          ? ""
          : book
            ? `${order.supplierName}'s price book (${book.name}) has none for this board: add it there, or `
            : `No price book is linked to ${order.supplierName}: link one on Setup › Board prices to fill in prices from now on, or `}
        {loaded === null ? "Edit the line and enter the price." : "edit the line and enter it."}
      </span>
      <BoardPricesButton />
    </div>
  );
}
