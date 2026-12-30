import { useAtomSet } from "@effect/atom-react";
import type { NumberSequence } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { useAppForm } from "@/components/form";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CommissionSettingsForm } from "@/components/setup/commission-settings";
import { LeadTimesForm } from "@/components/setup/lead-times";
import { OrderEntrySettingsForm } from "@/components/setup/order-entry-settings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { describeError } from "@/lib/errors";
import { label } from "@/lib/format";
import { sequencesKey, setNumberSequenceMutation } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/setup/sequences")({ component: SequencesPage });

/** What each series numbers, as staff call it. */
const seriesNames: Record<string, string> = {
  quote: "Quotes with no customer (XXX)",
  sales_order: "Sales orders",
  job: "Jobs",
  purchase: "Purchases",
  grn: "Goods received notes",
  bol: "BOLs",
  invoice: "Invoices",
  manual_invoice: "Manual invoices",
  credit_note: "Credit notes",
  trip: "Trips (RT-)",
};
const seriesName = (name: string) => seriesNames[name] ?? label(name);

const plain = (n: number) => String(n);

function SequencesPage() {
  const atom = RlOneClient.query("listNumberSequences", undefined, {
    reactivityKeys: [sequencesKey],
  });
  const [raising, setRaising] = useState<NumberSequence | null>(null);
  const canRaise = useAccess().canCall("setNumberSequence");

  const columns: ReadonlyArray<Column<NumberSequence>> = [
    { header: "Series", cell: (s) => seriesName(s.name), sort: (s) => seriesName(s.name) },
    {
      header: "Next number",
      cell: (s) => <span className="font-mono">{s.nextValue}</span>,
      sort: (s) => s.nextValue,
      numeric: true,
    },
    {
      header: "Last number in range",
      cell: (s) => (s.maxValue === null ? "—" : <span className="font-mono">{s.maxValue}</span>),
      sort: (s) => s.maxValue,
      numeric: true,
    },
    ...(canRaise
      ? [
          {
            header: "",
            cell: (s: NumberSequence) => (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Raise ${seriesName(s.name)}`}
                onClick={() => setRaising(s)}
              >
                Raise
              </Button>
            ),
            className: "text-right",
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Document numbers"
      history="sequences"
      description="The number each document series hands out next. A series can be raised to continue from another system, but never lowered, so numbers are never reused."
    >
      <RaiseDialog sequence={raising} onClose={() => setRaising(null)} />
      <Section title="Series">
        <QueryView atom={atom}>
          {(rows) => (
            <DataTable rows={rows} columns={columns} rowKey={(s) => s.name} empty="No series." />
          )}
        </QueryView>
      </Section>
      <Section
        title="Lead times"
        description="Sales: days added to the order date to propose a new sales order line's due date (0: the order date itself). Purchase: days added to today for a purchase order line entered without one (0 proposes nothing)."
      >
        <LeadTimesForm />
      </Section>
      <Section
        title="Order entry"
        description="Ticked: every new job that needs board goes to Board decisions, where someone picks stock sheets or a supplier, unless whoever enters the order or converts the quote unticks it. Unticked: jobs go to Board to order unless it is ticked for them."
      >
        <OrderEntrySettingsForm />
      </Section>
      <Section
        title="Commission"
        description="Sales by rep leaves a charge out of the commission base when its description has one of these words, or its plural. Separate them with commas. Items are never left out."
      >
        <CommissionSettingsForm />
      </Section>
    </Page>
  );
}

function RaiseDialog({
  sequence,
  onClose,
}: {
  readonly sequence: NumberSequence | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={sequence !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {sequence && <RaiseForm sequence={sequence} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function RaiseForm({
  sequence,
  onDone,
}: {
  readonly sequence: NumberSequence;
  readonly onDone: () => void;
}) {
  const setSequence = useAtomSet(setNumberSequenceMutation, { mode: "promiseExit" });
  const [confirming, setConfirming] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const name = seriesName(sequence.name);
  const ceiling = sequence.maxValue;

  const NextNumber = Schema.Struct({
    nextValue: Schema.Number.annotate({ message: "Enter the next number" }).check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThan(sequence.nextValue, {
        message: `Enter a number above ${plain(sequence.nextValue)}: a series is never lowered`,
      }),
      ...(ceiling === null
        ? []
        : [
            Schema.isLessThanOrEqualTo(ceiling, {
              message: `This series ends at ${plain(ceiling)}`,
            }),
          ]),
    ),
  });

  const form = useAppForm({
    defaultValues: { nextValue: undefined as number | undefined },
    validators: { onChange: Schema.toStandardSchemaV1(NextNumber) },
    onSubmit: ({ value }) => {
      setServerError(null);
      setConfirming(value.nextValue ?? null);
    },
  });

  const save = async (nextValue: number) => {
    setPending(true);
    setServerError(null);
    const exit = await setSequence({
      payload: { name: sequence.name, nextValue },
      reactivityKeys: [sequencesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${name} continue from ${plain(nextValue)}`);
      onDone();
      return;
    }
    const error = Cause.squash(exit.cause) as { _tag?: string };
    setServerError(
      error._tag === "ValidationFailed"
        ? `${name} has moved on since this page loaded. Close this, check the next number and try again.`
        : describeError(error),
    );
  };

  if (confirming !== null) {
    const skipped = confirming - sequence.nextValue;
    return (
      <div>
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>
            Raise {name} to {plain(confirming)}?
          </DialogTitle>
          <DialogDescription>The next one will be number {plain(confirming)}.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 px-6 py-5">
          <div className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              {skipped === 1
                ? `Number ${plain(sequence.nextValue)} will never be used.`
                : `Numbers ${plain(sequence.nextValue)} to ${plain(confirming - 1)} will never be used.`}{" "}
              A series can't be lowered again afterwards.
            </span>
          </div>
          {serverError && (
            <div
              role="alert"
              className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
              {serverError}
            </div>
          )}
        </div>
        <DialogFooter className="bg-muted/30 border-t px-6 py-4">
          <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>
            Back
          </Button>
          <Button type="button" onClick={() => save(confirming)} disabled={pending}>
            Raise to {plain(confirming)}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Raise {name}</DialogTitle>
        <DialogDescription>
          The next number is {plain(sequence.nextValue)}. Raise it to carry on from numbers already
          used elsewhere.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <form.AppField name="nextValue">
          {(f) => <f.NumberField label="New next number" autoFocus step={1} />}
        </form.AppField>
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Continue</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
