import { useAtomSet } from "@effect/atom-react";
import type { CreditOverride, CreditOverrideKind } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge as Badge, type Tone } from "@/components/app/page";
import { ConfirmDialog, useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, DespatchLink, InvoiceLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { StatusBadge, statusText } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import {
  cancelCreditOverrideMutation,
  createCreditOverrideMutation,
  creditOverridesAtom,
  creditOverridesKey,
} from "@/rpc/finance";

const overrideSearch = searchParams({ customer: string });

export const Route = createFileRoute("/_staff/finance/credit-overrides")({
  validateSearch: overrideSearch,
  component: CreditOverridesPage,
});

/**
 * A shipment is let through on a BOL, or on a manual invoice that ships its goods. Their numbers
 * don't meet: BOLs stop below where manual invoices start (docs/departures.md, number ranges).
 */
const FIRST_MANUAL_INVOICE = 700_000;

const statusMeta: Record<CreditOverride["status"], { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "info" },
  used: { label: "Used", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/**
 * PCKs017 Override Credit Check: an account on stop gets one order or one despatch through,
 * with the reason kept. Checking balances against the credit limit waits on accounting's
 * figures (go-live questionnaire A15).
 */
function CreditOverridesPage() {
  const search = Route.useSearch();
  const { canCall } = useAccess();
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<CreditOverride | null>(null);
  const cancel = useAtomSet(cancelCreditOverrideMutation, { mode: "promiseExit" });
  const canAdd = canCall("createCreditOverride");

  const columns: ReadonlyArray<Column<CreditOverride>> = [
    {
      header: "Code",
      sort: (o) => o.customerCode,
      cell: (o) => <CustomerLink code={o.customerCode} />,
    },
    {
      header: "Customer",
      className: "w-1/6",
      sort: (o) => o.customerName,
      cell: (o) => <OneLine fill>{o.customerName}</OneLine>,
    },
    {
      header: "Credit",
      sort: (o) => o.creditStatus,
      csv: (o) => statusText(o.creditStatus, "customer"),
      cell: (o) => <StatusBadge kind="customer" status={o.creditStatus} />,
    },
    {
      header: "For",
      sort: (o) => o.kind,
      csv: (o) => (o.kind === "order" ? "One order" : "One shipment"),
      cell: (o) => (o.kind === "order" ? "One order" : "One shipment"),
    },
    {
      header: "Reason",
      manyLines: true,
      className: "w-1/4 min-w-32",
      cell: (o) => o.reason,
      csv: (o) => o.reason,
    },
    {
      header: "Given by",
      priority: 2,
      sort: (o) => o.createdBy,
      cell: (o) => o.createdBy || "—",
    },
    {
      header: "Given",
      priority: 1,
      sort: (o) => o.createdAt,
      cell: (o) => dateTime(o.createdAt),
    },
    {
      header: "Status",
      sort: (o) => statusMeta[o.status].label,
      cell: (o) => <Badge tone={statusMeta[o.status].tone}>{statusMeta[o.status].label}</Badge>,
    },
    {
      header: "Let through",
      sort: (o) => o.usedRef,
      cell: (o) =>
        o.usedRef === null ? (
          "—"
        ) : o.kind === "order" ? (
          <OrderLink orderNo={o.usedRef} />
        ) : o.usedRef >= FIRST_MANUAL_INVOICE ? (
          <InvoiceLink invoiceNo={o.usedRef} />
        ) : (
          <DespatchLink despatchNo={o.usedRef} />
        ),
    },
    {
      header: "Cancelled",
      priority: 3,
      sort: (o) => o.cancelledAt,
      cell: (o) => (o.cancelledAt ? dateTime(o.cancelledAt) : "—"),
    },
    {
      header: "Cancelled by",
      priority: 3,
      sort: (o) => o.cancelledBy,
      cell: (o) => o.cancelledBy || "—",
    },
    ...(canAdd
      ? [
          {
            header: "",
            cell: (o: CreditOverride) =>
              o.status === "open" && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Cancel override for ${o.customerCode}`}
                  onClick={() => setCancelling(o)}
                >
                  Cancel
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Credit overrides"
      description="An account on stop can't order or take a shipment. An override lets one order (and the lines later added to it) or one shipment through, and keeps who gave it and why."
      actions={
        canAdd && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            Add override
          </Button>
        )
      }
    >
      <Section title="Overrides">
        <QueryView atom={creditOverridesAtom(search.customer?.toUpperCase())}>
          {(rows) => (
            <DataTable
              rows={rows}
              exportAs="credit-overrides"
              columns={columns}
              rowKey={(o) => o.id}
              empty="No credit overrides."
            />
          )}
        </QueryView>
      </Section>
      <AddOverrideDialog
        open={adding}
        onOpenChange={setAdding}
        initialCustomer={search.customer?.toUpperCase() ?? ""}
      />
      {cancelling && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setCancelling(null)}
          title={`Cancel the override for ${cancelling.customerCode}?`}
          description="Delete - are you sure? It will let nothing through. It stays on the list as cancelled."
          confirmLabel="Cancel override"
          cancelLabel="Keep it"
          onConfirm={async () => {
            const exit = await cancel({
              payload: { id: cancelling.id },
              reactivityKeys: [creditOverridesKey],
            });
            if (Exit.isSuccess(exit)) toast.success("Override cancelled");
            return exit;
          }}
        />
      )}
    </Page>
  );
}

function AddOverrideDialog({
  open,
  onOpenChange,
  initialCustomer,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialCustomer: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add credit override</DialogTitle>
          <DialogDescription>
            Lets one order or one shipment through for an account on stop. It is used by the next
            one and kept with it.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AddOverrideForm initialCustomer={initialCustomer} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddOverrideForm({
  initialCustomer,
  onDone,
}: {
  readonly initialCustomer: string;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createCreditOverrideMutation, { mode: "promiseExit" });
  // A code from the URL that could not be an account's is not shown as a chosen customer.
  const [startCode] = useState(/^[A-Z0-9]{1,10}$/.test(initialCustomer) ? initialCustomer : "");
  const [customerCode, setCustomerCode] = useState(startCode);
  const [kind, setKind] = useState<CreditOverrideKind>("order");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);

  useDirtyDialog(customerCode !== startCode || kind !== "order" || reason.trim() !== "");

  const submit = async () => {
    setError(null);
    const code = customerCode;
    if (code === "") {
      setError("Choose the customer.");
      return;
    }
    if (reason.trim() === "") {
      setError("Say why the account is let through.");
      return;
    }
    setBusy(true);
    const exit = await create({
      payload: { customerCode: code, kind, reason: reason.trim() },
      reactivityKeys: [creditOverridesKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Override added for ${code}`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {/* Customer has the dialog's width, so its name shows beside the code; a longer one is cut short. */}
      <div className="grid grid-cols-1 gap-2">
        <Label htmlFor="override-customer">Customer</Label>
        {/* Found by name or code, as the old screen's customer search does (PCKs017). */}
        <CustomerPicker
          id="override-customer"
          value={customerCode || null}
          allowNone={false}
          placeholder="Choose a customer"
          onChange={(code) => setCustomerCode(code ?? "")}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="override-kind">Lets through</Label>
        <Select value={kind} onValueChange={(v) => setKind(v as CreditOverrideKind)}>
          <SelectTrigger id="override-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="order">One order</SelectItem>
            <SelectItem value="despatch">One shipment</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="override-reason">Reason</Label>
        <Textarea
          id="override-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Add override
        </Button>
      </DialogFooter>
    </form>
  );
}
