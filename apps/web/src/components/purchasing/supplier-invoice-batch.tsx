import { useAtomSet } from "@effect/atom-react";
import type { PurchaseInvoiceSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { BookCheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { downloadSupplierInvoiceLines } from "@/components/finance/supplier-invoice-export";
import { ErrorNote } from "@/components/purchasing/supplier-returns";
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
import { Separator } from "@/components/ui/separator";
import { describeExit } from "@/lib/errors";
import { formatInteger, formatMoneyIn } from "@/lib/format";
import { purchasingKey } from "@/rpc/purchasing";
import {
  exportPurchaseInvoiceLinesLookup,
  markPurchaseInvoicesPostedAtom,
} from "@/rpc/supplier-invoices";

const count = (n: number) => `${formatInteger(n)} supplier ${n === 1 ? "invoice" : "invoices"}`;

/** What invoices come to, one figure for each currency: two currencies never add up. */
const batchValue = (rows: ReadonlyArray<PurchaseInvoiceSummary>) => {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.currencyCode, (totals.get(r.currencyCode) ?? 0) + r.total);
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, total]) => formatMoneyIn(total, code))
    .join(" + ");
};

/** A floating bar for the ticked supplier invoices, as Sales invoices has: marks them posted. */
export function SupplierInvoiceBatchBar({
  selected,
  onDone,
}: {
  readonly selected: ReadonlyArray<PurchaseInvoiceSummary>;
  readonly onDone: () => void;
}) {
  const [posting, setPosting] = useState(false);
  if (selected.length === 0) return null;
  return (
    <>
      <div
        role="toolbar"
        aria-label="Selected supplier invoices"
        className="bg-popover text-popover-foreground shadow-lg ring-border animate-in fade-in-0 slide-in-from-bottom-2 fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 pl-3 ring-1 md:left-[calc(50%+var(--sidebar-width,0px)/2)]"
      >
        <span className="tabular text-sm font-medium whitespace-nowrap">
          {formatInteger(selected.length)} selected
        </span>
        <span className="text-muted-foreground tabular ml-1 hidden text-sm whitespace-nowrap sm:inline">
          · {batchValue(selected)}
        </span>
        <Separator orientation="vertical" className="mx-2 h-5" />
        <Button size="sm" variant="ghost" onClick={() => setPosting(true)}>
          <BookCheckIcon />
          Mark posted
        </Button>
        <Separator orientation="vertical" className="mx-1 h-5" />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={onDone}
          aria-label="Clear selection"
        >
          <XIcon />
        </Button>
      </div>
      <Dialog open={posting} onOpenChange={setPosting}>
        <DialogContent className="sm:max-w-md">
          <PostBatchForm
            rows={selected}
            onClose={() => setPosting(false)}
            onPosted={() => {
              setPosting(false);
              onDone();
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function PostBatchForm({
  rows,
  onClose,
  onPosted,
}: {
  readonly rows: ReadonlyArray<PurchaseInvoiceSummary>;
  readonly onClose: () => void;
  readonly onPosted: () => void;
}) {
  const id = useId();
  const mark = useAtomSet(markPurchaseInvoicesPostedAtom, { mode: "promiseExit" });
  const exportLines = useAtomSet(exportPurchaseInvoiceLinesLookup, { mode: "promiseExit" });
  const [postingRef, setPostingRef] = useState("");
  const [withFile, setWithFile] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = rows.slice(0, 6);

  const run = async () => {
    setBusy(true);
    setError(null);
    const ids = rows.map((r) => r.id);
    const ref = postingRef.trim();
    const exit = await mark({
      payload: { ids, postingRef: ref },
      reactivityKeys: [purchasingKey],
    });
    if (Exit.isFailure(exit)) {
      setBusy(false);
      setError(
        `${describeExit(exit)} Nothing in the batch was marked posted: refresh and try again.`,
      );
      return;
    }
    if (withFile) {
      const file = await exportLines({ payload: { ids } });
      if (Exit.isSuccess(file)) {
        downloadSupplierInvoiceLines(`supplier-invoices-posted-${ref || ids[0]}.csv`, file.value);
      } else {
        toast.error("Posted, but the file could not be made: use Export CSV instead.");
      }
    }
    toast.success(`${count(rows.length)} marked posted`);
    onPosted();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <DialogHeader>
        <DialogTitle>Mark {count(rows.length)} posted?</DialogTitle>
        <DialogDescription>
          Once accounting has keyed them. Nothing is sent from here; a posted invoice no longer
          changes.
        </DialogDescription>
      </DialogHeader>
      <div className="bg-muted/40 divide-border/70 divide-y rounded-lg border text-sm">
        {shown.map((r) => (
          <div key={r.id} className="flex items-center gap-3 px-3 py-2">
            <span className="font-medium">{r.invoiceNo}</span>
            <span className="text-muted-foreground min-w-0 flex-1 truncate">{r.supplierName}</span>
            <span className="tabular">{formatMoneyIn(r.total, r.currencyCode)}</span>
          </div>
        ))}
        {rows.length > shown.length && (
          <div className="text-muted-foreground px-3 py-2">
            and {formatInteger(rows.length - shown.length)} more
          </div>
        )}
        <div className="flex items-center justify-between px-3 py-2 font-medium">
          <span>Total</span>
          <span className="tabular">{batchValue(rows)}</span>
        </div>
      </div>
      <Field>
        <FieldLabel htmlFor={`${id}-ref`}>Accounting reference</FieldLabel>
        <Input
          id={`${id}-ref`}
          autoComplete="off"
          placeholder="Optional, kept on every one of them"
          value={postingRef}
          onChange={(e) => setPostingRef(e.target.value)}
        />
      </Field>
      <div className="flex items-center gap-2 text-sm">
        <Checkbox
          id={`${id}-file`}
          checked={withFile}
          onCheckedChange={(next) => setWithFile(next === true)}
        />
        <Label htmlFor={`${id}-file`} className="font-normal">
          Download the export file (CSV of the invoice lines)
        </Label>
      </div>
      <ErrorNote message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          Not yet
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Mark posted
        </Button>
      </DialogFooter>
    </form>
  );
}
