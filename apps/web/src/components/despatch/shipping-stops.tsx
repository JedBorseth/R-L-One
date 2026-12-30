import type { ShippingRules } from "@rl-one/domain";
import { HandIcon } from "lucide-react";
import { StatusBadge } from "@/components/app/page";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

type Rules = Pick<ShippingRules, "notifyBeforeShipping" | "invoiceBeforeShipping">;

/** What whoever ships has said was done. */
export interface ShippingAnswers {
  readonly customerNotified: boolean;
  readonly invoiceSentFirst: boolean;
}

export const NOT_ANSWERED: ShippingAnswers = { customerNotified: false, invoiceSentFirst: false };

/** The answers these rules ask for, to send with the shipment. */
export const answersFor = (rules: Rules, answers: ShippingAnswers) => ({
  ...(rules.notifyBeforeShipping ? { customerNotified: answers.customerNotified } : {}),
  ...(rules.invoiceBeforeShipping ? { invoiceSentFirst: answers.invoiceSentFirst } : {}),
});

/** "Notify first" and "Invoice first", beside a line that is ready to ship. */
export function ShippingStopBadges({ rules }: { readonly rules: Rules }) {
  return (
    <>
      {rules.notifyBeforeShipping && (
        <span title="Tell the customer before this ships">
          <StatusBadge tone="warning">Notify first</StatusBadge>
        </span>
      )}
      {rules.invoiceBeforeShipping && (
        <span title="Send the customer the invoice before this ships">
          <StatusBadge tone="warning">Invoice first</StatusBadge>
        </span>
      )}
    </>
  );
}

/**
 * What the customer wants done before their goods leave (docs/transport.md, "Before it ships").
 * It can't ship until each is ticked; nothing shows for a customer who asks for neither.
 */
export function ShippingStops({
  rules,
  answers,
  onChange,
}: {
  readonly rules: Rules;
  readonly answers: ShippingAnswers;
  readonly onChange: (answers: ShippingAnswers) => void;
}) {
  if (!rules.notifyBeforeShipping && !rules.invoiceBeforeShipping) return null;
  return (
    <fieldset
      className="bg-warning-soft text-warning-ink flex items-start gap-3 rounded-lg px-3.5 py-3 text-sm"
      data-testid="shipping-stops"
    >
      <legend className="sr-only">Before this ships</legend>
      <HandIcon className="mt-0.5 size-4 shrink-0" />
      <div className="grid gap-2">
        {rules.notifyBeforeShipping && (
          <div className="grid gap-1">
            <p className="font-medium">Notify first: tell the customer before this ships.</p>
            <Label className="text-sm font-normal">
              <Checkbox
                checked={answers.customerNotified}
                onCheckedChange={(v) => onChange({ ...answers, customerNotified: v === true })}
              />
              Customer told
            </Label>
          </div>
        )}
        {rules.invoiceBeforeShipping && (
          <div className="grid gap-1">
            <p className="font-medium">
              Invoice before shipping: the customer needs the invoice before the goods leave.
            </p>
            <p className="opacity-90">
              To have one before the BOL is made, accounting bills the order ahead.
            </p>
            <Label className="text-sm font-normal">
              <Checkbox
                checked={answers.invoiceSentFirst}
                onCheckedChange={(v) => onChange({ ...answers, invoiceSentFirst: v === true })}
              />
              Invoice sent
            </Label>
          </div>
        )}
      </div>
    </fieldset>
  );
}
