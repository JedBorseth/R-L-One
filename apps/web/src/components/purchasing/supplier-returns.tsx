import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { GoodsReceiptLine, IsoDate, SupplierReturn } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, Loader2Icon, PrinterIcon, Undo2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { RowRecordButtons } from "@/components/app/record-sheet";
import { useCommentCounts } from "@/components/comments/comments-button";
import { type Column, DataTable } from "@/components/data-table";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { GoodsReceiptLink, PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatMoneyIn, money, qty, todayIso } from "@/lib/format";
import { returnUnit } from "@/lib/units";
import { purchasingKey } from "@/rpc/purchasing";
import { partPalletsAtom, stockKey } from "@/rpc/stock";
import { cancelSupplierReturnAtom, returnToSupplierAtom } from "@/rpc/supplier-invoices";

/** A refusal or error shown in a dialog or form. */
export function ErrorNote({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/** Which pallets the goods came in on, and where to go and get them. */
function WhereTheGoodsAre({
  partId,
  palletIds,
}: {
  readonly partId: number;
  readonly palletIds: ReadonlyArray<number>;
}) {
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(partId)), () => []);
  const received = pallets.filter((p) => palletIds.includes(p.id));
  if (received.length === 0) return null;
  return (
    <ul className="grid gap-0.5 text-sm" aria-label="Where the goods are">
      {received.map((p) => (
        <li key={p.id}>
          Pallet <span className="font-mono">#{p.id}</span> at {p.locationCode}: {qty(p.quantity)}{" "}
          on it
        </li>
      ))}
    </ul>
  );
}

/**
 * Send goods from a receipt line back to the supplier (OrderlineBOX `PCKt001err`): how many,
 * why, and whether the goods stay in stock (a credit only) or the supplier sends them again.
 */
export function ReturnToSupplierDialog({
  grnNo,
  line,
  open,
  onOpenChange,
  onReturned,
}: {
  readonly grnNo: number;
  readonly line: GoodsReceiptLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Once it is saved, with the return. */
  readonly onReturned?: (ret: SupplierReturn) => void;
}) {
  const id = useId();
  const send = useAtomSet(returnToSupplierAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [returnedOn, setReturnedOn] = useState(todayIso());
  const [retain, setRetain] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = Number(quantity);
  const { can } = useAccess();

  const run = async () => {
    if (!(amount > 0)) return setError("Enter the quantity going back.");
    if (!reason.trim()) return setError("Say why the goods are going back.");
    setBusy(true);
    setError(null);
    const exit = await send({
      payload: {
        grnLineId: line.id,
        quantity: amount,
        reason: reason.trim(),
        ...(retain ? { retainStock: true } : {}),
        ...(replace ? { expectReplacement: true } : {}),
        ...(returnedOn ? { returnedOn: returnedOn as IsoDate } : {}),
      },
      reactivityKeys: [purchasingKey, stockKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const returnId = exit.value.id;
      toast.success(`Return ${returnId} recorded`, {
        action: {
          label: "Returns note",
          onClick: () =>
            void navigate({
              to: "/supplier-returns/$returnId/print",
              params: { returnId: String(returnId) },
            }),
        },
      });
      setQuantity("");
      setReason("");
      onOpenChange(false);
      onReturned?.(exit.value);
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md" dirty={quantity.trim() !== "" || reason.trim() !== ""}>
        <DialogHeader>
          <DialogTitle>Return to supplier</DialogTitle>
          <DialogDescription>
            GRN {grnNo}, PO line {line.lineNo}: {line.description || line.partNo} (
            {qty(line.quantity)} received). The goods come off the receipt's pallets and off the PO
            line, unless they stay in stock. What the supplier has billed already is asked back as a
            credit note.
          </DialogDescription>
        </DialogHeader>
        {open && !retain && line.partId !== null && can("stock.view") && (
          <WhereTheGoodsAre partId={line.partId} palletIds={line.palletIds} />
        )}
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor={`${id}-qty`}>Quantity returned</FieldLabel>
              <Input
                id={`${id}-qty`}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-on`}>Returned on</FieldLabel>
              <Input
                id={`${id}-on`}
                type="date"
                value={returnedOn}
                onChange={(e) => setReturnedOn(e.target.value)}
              />
              <ClosedDateNote date={returnedOn} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
            <Textarea
              id={`${id}-reason`}
              rows={2}
              placeholder="e.g. Wrong grade delivered"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={`${id}-retain`}
              checked={retain}
              onCheckedChange={(checked) => {
                setRetain(checked === true);
                if (checked === true) setReplace(false);
              }}
            />
            <Label htmlFor={`${id}-retain`} className="block font-normal">
              Keep the goods in stock
              <span className="text-muted-foreground block text-xs">
                Records the return for a credit only; nothing leaves stock.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={`${id}-replace`}
              checked={replace}
              disabled={retain}
              onCheckedChange={(checked) => setReplace(checked === true)}
              aria-label="The supplier sends them again"
            />
            <Label htmlFor={`${id}-replace`} className="block font-normal">
              The supplier sends them again
              <span className="text-muted-foreground block text-xs">
                The PO line reopens for the replacement. Otherwise a follow-up asks for credit.
                Goods already billed are credited either way: the replacement is billed on its own.
              </span>
            </Label>
          </div>
        </div>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Return goods
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Cancelled 5 Mar 2027, 10:02 by ZZ: wrong BOL", for a return cancelled as a mistake. */
export const cancelledText = (r: {
  readonly cancelledAt: Date | null;
  readonly cancelledByName: string | null;
  readonly cancelReason: string;
}) =>
  r.cancelledAt === null
    ? null
    : `Cancelled ${dateTime(r.cancelledAt)}${r.cancelledByName ? ` by ${r.cancelledByName}` : ""}: ${r.cancelReason}`;

/** Cancel a return recorded by mistake, customer's or supplier's, saying why. */
export function CancelReturnDialog({
  returnNo,
  open,
  onOpenChange,
  onCancel,
  children,
}: {
  readonly returnNo: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Cancels it; answers with what stopped it, or null when it is done. */
  readonly onCancel: (reason: string) => Promise<string | null>;
  /** What cancelling puts back. */
  readonly children: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!reason.trim()) return setError("Say why the return is cancelled.");
    setBusy(true);
    setError(null);
    const refused = await onCancel(reason.trim());
    setBusy(false);
    if (refused !== null) return setError(refused);
    toast.success(`Return ${returnNo} cancelled`);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHeader>
          <DialogTitle>Cancel return {returnNo}?</DialogTitle>
          <DialogDescription>{children}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={id}>Reason</FieldLabel>
          <Input
            id={id}
            autoComplete="off"
            placeholder="e.g. Wrong quantity entered"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep return
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Cancel return
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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
            cell: (r: SupplierReturn) => formatMoneyIn(r.value, buying(r), money),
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
