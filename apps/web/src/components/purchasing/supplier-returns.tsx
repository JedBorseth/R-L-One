import { useAtomSet } from "@effect/atom-react";
import type { SupplierReturn } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PrinterIcon, Undo2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { RowRecordButtons } from "@/components/app/record-sheet";
import { useCommentCounts } from "@/components/comments/comments-button";
import { type Column, DataTable } from "@/components/data-table";
import { GoodsReceiptLink, PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { date, dateTime, money, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { returnUnit } from "@/lib/units";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { cancelSupplierReturnAtom } from "@/rpc/supplier-invoices";

const CancelReturnDialog = openedLater(() =>
  import("./supplier-return-dialogs").then((m) => m.CancelReturnDialog),
);

/** "Cancelled 5 Mar 2027, 10:02 by ZZ: wrong BOL", for a return cancelled as a mistake. */
export const cancelledText = (r: {
  readonly cancelledAt: Date | null;
  readonly cancelledByName: string | null;
  readonly cancelReason: string;
}) =>
  r.cancelledAt === null
    ? null
    : `Cancelled ${dateTime(r.cancelledAt)}${r.cancelledByName ? ` by ${r.cancelledByName}` : ""}: ${r.cancelReason}`;

function CancelSupplierReturnAction({ ret }: { readonly ret: SupplierReturn }) {
  const cancel = useAtomSet(cancelSupplierReturnAtom, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Cancel return ${ret.id}`}
        onClick={() => setOpen(true)}
      >
        <Undo2Icon />
        Cancel
      </Button>
      <CancelReturnDialog
        returnNo={ret.id}
        open={open}
        onOpenChange={setOpen}
        onCancel={async (reason) => {
          const exit = await cancel({
            payload: { id: ret.id, reason },
            reactivityKeys: [purchasingKey, stockKey],
          });
          return Exit.isSuccess(exit) ? null : describeExit(exit);
        }}
      >
        For a return recorded by mistake.{" "}
        {ret.retainStock
          ? "The goods stayed in stock, so only the return is undone."
          : `The goods go back on the pallets they came from and count as received on PO ${ret.poNo} again.`}{" "}
        A follow-up still asking for credit is cleared. The return is kept, marked cancelled.
      </CancelReturnDialog>
    </>
  );
}

/** Opens the return's returns note, to print and send back with the goods. */
export function ReturnsNoteLink({ returnId }: { readonly returnId: number }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link
        to="/supplier-returns/$returnId/print"
        params={{ returnId: String(returnId) }}
        aria-label={`Returns note ${returnId}`}
      >
        <PrinterIcon />
        Returns note
      </Link>
    </Button>
  );
}

/** How a return left the goods: out of stock, kept, to be sent again, or not returned at all. */
export const returnKind = (r: SupplierReturn) =>
  r.cancelledAt !== null
    ? "Cancelled"
    : r.retainStock
      ? "Kept in stock"
      : r.expectReplacement
        ? "To be sent again"
        : "For credit";

/** The supplier invoices that billed what went back, and whether its credit is still due. */
function BilledOn({ ret }: { readonly ret: SupplierReturn }) {
  if (ret.billedOn.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-x-1.5">
      {ret.billedOn.map((b) => (
        <Link
          key={b.invoiceId}
          to="/supplier-invoices/$id"
          params={{ id: String(b.invoiceId) }}
          className="underline"
        >
          {b.invoiceNo}
        </Link>
      ))}
      <span
        className={ret.creditFollowUpId === null ? "text-muted-foreground" : "text-warning-ink"}
      >
        {ret.creditFollowUpId === null ? "settled" : "credit due"}
      </span>
    </span>
  );
}

/** Returns as a table: on a receipt, or across receipts with their supplier and PO. */
export function SupplierReturnList({
  returns,
  showReceipt = false,
  showCosts,
  empty,
  creditAction,
}: {
  readonly returns: ReadonlyArray<SupplierReturn>;
  readonly showReceipt?: boolean;
  readonly showCosts: boolean;
  readonly empty: string;
  /** Records the credit note a return is owed. */
  readonly creditAction?: (ret: SupplierReturn) => ReactNode;
}) {
  const canCancel = useAccess().canCall("cancelSupplierReturn");
  const { buying } = useCadRates();
  const comments = useCommentCounts(
    "supplierReturn",
    returns.map((r) => String(r.id)),
  );
  const columns: ReadonlyArray<Column<SupplierReturn>> = [
    { header: "Return", cell: (r) => r.id, numeric: true, sort: (r) => r.id },
    { header: "Returned on", cell: (r) => date(r.returnedOn), sort: (r) => r.returnedOn },
    ...(showReceipt
      ? [
          {
            header: "Supplier",
            cell: (r: SupplierReturn) => <SupplierLink code={r.supplierCode} />,
            sort: (r: SupplierReturn) => r.supplierCode,
          },
          {
            header: "GRN",
            cell: (r: SupplierReturn) => <GoodsReceiptLink grnNo={r.grnNo} />,
            sort: (r: SupplierReturn) => r.grnNo,
          },
          {
            header: "PO / line",
            cell: (r: SupplierReturn) => (
              <PurchaseOrderLink poNo={r.poNo}>
                {r.poNo}/{r.lineNo}
              </PurchaseOrderLink>
            ),
            sort: (r: SupplierReturn) => `${r.poNo}/${r.lineNo}`,
          },
        ]
      : [
          {
            header: "PO line",
            cell: (r: SupplierReturn) => r.lineNo,
            numeric: true,
            sort: (r: SupplierReturn) => r.lineNo,
          },
        ]),
    {
      header: "Part",
      cell: (r) => (
        <OneLine text={r.partNo ?? (r.partId === null ? null : String(r.partId))}>
          {r.partId !== null && <PartLink partId={r.partId}>{r.partNo ?? r.partId}</PartLink>}
        </OneLine>
      ),
      sort: (r) => r.partNo,
    },
    {
      header: "Quantity",
      cell: (r) => `${qty(r.quantity)} ${returnUnit(r)}`,
      numeric: true,
      sort: (r) => r.quantity,
    },
    ...(showCosts
      ? [
          {
            header: "Value",
            cell: (r: SupplierReturn) => moneyIn(r.value, buying(r), money),
            numeric: true,
            sort: (r: SupplierReturn) => r.value,
          },
        ]
      : []),
    { header: "How", cell: (r) => <span data-whole="">{returnKind(r)}</span>, sort: returnKind },
    ...(returns.some((r) => r.billedOn.length > 0)
      ? [
          {
            header: "Billed on",
            cell: (r: SupplierReturn) => <BilledOn ret={r} />,
          },
        ]
      : []),
    {
      header: "Reason",
      className: fillColumn,
      cell: (r) => <OneLine fill text={cancelledText(r) ?? r.reason} />,
      sort: (r) => r.reason,
    },
    {
      header: "By",
      priority: 2,
      cell: (r) => <OneLine text={r.createdByName} className="max-w-36" />,
      sort: (r) => r.createdByName,
    },
    {
      header: "",
      cell: (r) => (
        <span className="inline-flex items-center">
          <RowRecordButtons
            kind="supplierReturn"
            recordKey={r.id}
            title={`Return to supplier ${r.id}`}
            comments={comments(r.id)}
            anchor={`supplier-return-${r.id}-`}
          />
          {r.cancelledAt === null && (
            <>
              {creditAction?.(r)}
              <ReturnsNoteLink returnId={r.id} />
              {canCancel && <CancelSupplierReturnAction ret={r} />}
            </>
          )}
        </span>
      ),
      className: "text-right",
    },
  ];
  return <DataTable rows={returns} columns={columns} rowKey={(r) => r.id} empty={empty} />;
}
