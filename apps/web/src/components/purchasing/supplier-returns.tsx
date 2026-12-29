import { useAtomSet } from "@effect/atom-react";
import type { GoodsReceiptLine, IsoDate, SupplierReturn } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CircleAlertIcon, Loader2Icon, PrinterIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { GoodsReceiptLink, PartLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { CutShort, FillText, fillColumn } from "@/components/purchasing/cells";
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
import { describeExit } from "@/lib/errors";
import { date, money, qty, todayIso } from "@/lib/format";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { returnToSupplierAtom } from "@/rpc/supplier-invoices";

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

/**
 * Send goods from a receipt line back to the supplier (OrderlineBOX `PCKt001err`): how many,
 * why, and whether the goods stay in stock (a credit only) or the supplier sends them again.
 */
export function ReturnToSupplierDialog({
  grnNo,
  line,
  open,
  onOpenChange,
}: {
  readonly grnNo: number;
  readonly line: GoodsReceiptLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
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
            line, unless they stay in stock.
          </DialogDescription>
        </DialogHeader>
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

/** How a return left the goods: out of stock, kept, or to be sent again. */
export const returnKind = (r: SupplierReturn) =>
  r.retainStock ? "Kept in stock" : r.expectReplacement ? "To be sent again" : "For credit";

/** Returns as a table: on a receipt, or across receipts with their supplier and PO. */
export function SupplierReturnList({
  returns,
  showReceipt = false,
  showCosts,
  empty,
}: {
  readonly returns: ReadonlyArray<SupplierReturn>;
  readonly showReceipt?: boolean;
  readonly showCosts: boolean;
  readonly empty: string;
}) {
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
        <CutShort text={r.partNo ?? (r.partId === null ? null : String(r.partId))}>
          {r.partId !== null && <PartLink partId={r.partId}>{r.partNo ?? r.partId}</PartLink>}
        </CutShort>
      ),
      sort: (r) => r.partNo,
    },
    {
      header: "Quantity",
      cell: (r) => `${qty(r.quantity)} ${r.unitCode}`,
      numeric: true,
      sort: (r) => r.quantity,
    },
    ...(showCosts
      ? [
          {
            header: "Value",
            cell: (r: SupplierReturn) => money(r.value),
            numeric: true,
            sort: (r: SupplierReturn) => r.value,
          },
        ]
      : []),
    { header: "How", cell: (r) => <span data-whole="">{returnKind(r)}</span>, sort: returnKind },
    {
      header: "Reason",
      className: fillColumn,
      cell: (r) => <FillText text={r.reason} />,
      sort: (r) => r.reason,
    },
    {
      header: "By",
      priority: 2,
      cell: (r) => <CutShort text={r.createdByName} className="max-w-36" />,
      sort: (r) => r.createdByName,
    },
    { header: "", cell: (r) => <ReturnsNoteLink returnId={r.id} />, className: "text-right" },
  ];
  return <DataTable rows={returns} columns={columns} rowKey={(r) => r.id} empty={empty} />;
}
