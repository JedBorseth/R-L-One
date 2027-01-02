import type { CreditOverride, CreditOverrideKind } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge as Badge, type Tone } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { ConfirmDialog, useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { CustomerLink, DespatchLink, InvoiceLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, lastColumn, useConfirmed } from "@/components/setup/setup-parts";
import { StatusBadge, statusText } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { dateTime } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { useSave } from "@/lib/use-save";
import {
  cancelCreditOverrideMutation,
  createCreditOverrideMutation,
  creditOverridesAtom,
  creditOverridesKey,
} from "@/rpc/finance";

export const Route = createFileRoute("/_staff/finance/credit-overrides")({
  validateSearch: searchParams({ customer: string }),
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

const KINDS: Record<CreditOverrideKind, string> = {
  order: "One order",
  despatch: "One shipment",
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
  const cancel = useConfirmed(cancelCreditOverrideMutation, [creditOverridesKey]);
  const canAdd = canCall("createCreditOverride");

  const columns: ReadonlyArray<Column<CreditOverride>> = [
    column(
      "Code",
      (o) => o.customerCode,
      (code) => <CustomerLink code={code} />,
    ),
    column(
      "Customer",
      (o) => o.customerName,
      (name) => <OneLine fill>{name}</OneLine>,
      { className: "w-1/6" },
    ),
    {
      header: "Credit",
      sort: (o) => o.creditStatus,
      csv: (o) => statusText(o.creditStatus, "customer"),
      cell: (o) => <StatusBadge kind="customer" status={o.creditStatus} />,
    },
    {
      header: "For",
      sort: (o) => o.kind,
      csv: (o) => KINDS[o.kind],
      cell: (o) => KINDS[o.kind],
    },
    {
      header: "Reason",
      className: "w-1/4",
      cell: (o) => <OneLine fill>{o.reason}</OneLine>,
      csv: (o) => o.reason,
    },
    column(
      "Given by",
      (o) => o.createdBy,
      (name) => name || "—",
      { priority: 2 },
    ),
    column("Given", (o) => o.createdAt, dateTime, { priority: 1 }),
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
    column("Cancelled", (o) => o.cancelledAt, dateTime, { priority: 3 }),
    column(
      "Cancelled by",
      (o) => o.cancelledBy,
      (name) => name || "—",
      { priority: 3 },
    ),
    ...lastColumn<CreditOverride>(
      canAdd,
      (o) =>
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
    ),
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
          onConfirm={() => cancel({ id: cancelling.id }, "Override cancelled")}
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
        <DialogHead title="Add credit override">
          Lets one order or one shipment through for an account on stop. It is used by the next one
          and kept with it.
        </DialogHead>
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
  const save = useSave(createCreditOverrideMutation, [creditOverridesKey]);
  // A code from the URL that could not be an account's is not shown as a chosen customer.
  const [startCode] = useState(/^[A-Z0-9]{1,10}$/.test(initialCustomer) ? initialCustomer : "");
  const [customerCode, setCustomerCode] = useState(startCode);
  const [kind, setKind] = useState<CreditOverrideKind>("order");
  const [reason, setReason] = useState("");
  useSavingDialog(save.busy);
  useDirtyDialog(customerCode !== startCode || kind !== "order" || reason.trim() !== "");

  const submit = async () => {
    if (customerCode === "") return save.refuse("Choose the customer.");
    if (reason.trim() === "") return save.refuse("Say why the account is let through.");
    if (!(await save.run({ customerCode, kind, reason: reason.trim() }))) return;
    toast.success(`Override added for ${customerCode}`);
    onDone();
  };

  return (
    <form noValidate className="grid grid-cols-1 gap-4" onSubmit={submits(submit)}>
      {/* Customer has the dialog's width, so its name shows beside the code; a longer one is cut short. */}
      <Labelled id="override-customer" label="Customer" className="grid-cols-1">
        {/* Found by name or code, as the old screen's customer search does (PCKs017). */}
        <CustomerPicker
          id="override-customer"
          value={customerCode || null}
          allowNone={false}
          placeholder="Choose a customer"
          onChange={(code) => setCustomerCode(code ?? "")}
        />
      </Labelled>
      <Labelled id="override-kind" label="Lets through">
        <Choice
          value={kind}
          onChange={setKind}
          options={Object.entries(KINDS) as ReadonlyArray<[CreditOverrideKind, string]>}
          id="override-kind"
          className="w-full"
        />
      </Labelled>
      <Labelled id="override-reason" label="Reason">
        <Textarea
          id="override-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Labelled>
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onDone}
        locked={save.busy}
        save="Add override"
        disabled={save.busy}
      />
    </form>
  );
}
