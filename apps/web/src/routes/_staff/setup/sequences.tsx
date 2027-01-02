import type { NumberSequence } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Column } from "@/components/data-table";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Page, Section } from "@/components/page";
import { Refusal } from "@/components/refusal";
import { CommissionSettingsForm } from "@/components/setup/commission-settings";
import { FormFrame, NumberBox } from "@/components/setup/form-parts";
import { LeadTimesForm } from "@/components/setup/lead-times";
import { OrderEntrySettingsForm } from "@/components/setup/order-entry-settings";
import { column, figures, ListOf, lastColumn } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeError } from "@/lib/errors";
import { label } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { sequencesKey, setNumberSequenceMutation } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/setup/sequences")({ component: SequencesPage });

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
const number = (n: number) => <span className="font-mono">{n}</span>;
const seriesName = (name: string) => seriesNames[name] ?? label(name);

const sequencesAtom = RlOneClient.query("listNumberSequences", undefined, {
  reactivityKeys: [sequencesKey],
});

function SequencesPage() {
  const [raising, setRaising] = useState<NumberSequence | null>(null);
  const canRaise = useAccess().canCall("setNumberSequence");

  const columns: ReadonlyArray<Column<NumberSequence>> = [
    column("Series", (s) => seriesName(s.name)),
    figures("Next number", (s) => s.nextValue, number),
    figures("Last number in range", (s) => s.maxValue, number),
    ...lastColumn<NumberSequence>(
      canRaise,
      (s) => (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Raise ${seriesName(s.name)}`}
          onClick={() => setRaising(s)}
        >
          Raise
        </Button>
      ),
      { className: "text-right" },
    ),
  ];
  const close = () => setRaising(null);

  return (
    <Page
      title="Document numbers"
      history="sequences"
      description="The number each document series hands out next. A series can be raised to continue from another system, but never lowered, so numbers are never reused."
    >
      <DialogFor on={raising} onClose={close} className="gap-0 p-0 sm:max-w-md">
        {(sequence) => <RaiseForm sequence={sequence} onDone={close} />}
      </DialogFor>
      <Section title="Series">
        <ListOf
          atom={sequencesAtom}
          columns={columns}
          rowKey={(s) => s.name}
          onEdit={false}
          empty="No series."
        />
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

function RaiseForm({
  sequence,
  onDone,
}: {
  readonly sequence: NumberSequence;
  readonly onDone: () => void;
}) {
  const save = useSave(setNumberSequenceMutation, [sequencesKey], (exit) => {
    const error = Exit.isFailure(exit) ? (Cause.squash(exit.cause) as { _tag?: string }) : {};
    return error._tag === "ValidationFailed"
      ? `${name} has moved on since this page loaded. Close this, check the next number and try again.`
      : describeError(error);
  });
  const [confirming, setConfirming] = useState<number | null>(null);
  const name = seriesName(sequence.name);
  const ceiling = sequence.maxValue;

  const NextNumber = Schema.Struct({
    nextValue: Schema.Number.annotate({ message: "Enter the next number" }).check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThan(sequence.nextValue, {
        message: `Enter a number above ${sequence.nextValue}: a series is never lowered`,
      }),
      ...(ceiling === null
        ? []
        : [
            Schema.isLessThanOrEqualTo(ceiling, {
              message: `This series ends at ${ceiling}`,
            }),
          ]),
    ),
  });

  const form = useAppForm({
    defaultValues: { nextValue: undefined as number | undefined },
    validators: { onChange: Schema.toStandardSchemaV1(NextNumber) },
    onSubmit: ({ value }) => {
      save.refuse(null);
      setConfirming(value.nextValue ?? null);
    },
  });

  const raise = async (nextValue: number) => {
    if (!(await save.run({ name: sequence.name, nextValue }))) return;
    toast.success(`${name} continue from ${nextValue}`);
    onDone();
  };

  if (confirming !== null) {
    const skipped = confirming - sequence.nextValue;
    return (
      <div>
        <DialogHead framed title={`Raise ${name} to ${confirming}?`}>
          The next one will be number {confirming}.
        </DialogHead>
        <div className="grid gap-4 px-6 py-5">
          <div className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              {skipped === 1
                ? `Number ${sequence.nextValue} will never be used.`
                : `Numbers ${sequence.nextValue} to ${confirming - 1} will never be used.`}{" "}
              A series can't be lowered again afterwards.
            </span>
          </div>
          <Refusal message={save.error} />
        </div>
        <DialogButtons
          framed
          onCancel={() => setConfirming(null)}
          cancel="Back"
          save={`Raise to ${confirming}`}
          disabled={save.busy}
          onSave={() => raise(confirming)}
        />
      </div>
    );
  }

  return (
    <FormFrame
      noValidate
      framed
      form={form}
      head={
        <DialogHead framed title={`Raise ${name}`}>
          The next number is {sequence.nextValue}. Raise it to carry on from numbers already used
          elsewhere.
        </DialogHead>
      }
      error={null}
      onCancel={onDone}
      save="Continue"
    >
      <NumberBox of={form} name="nextValue" label="New next number" autoFocus step={1} />
    </FormFrame>
  );
}
