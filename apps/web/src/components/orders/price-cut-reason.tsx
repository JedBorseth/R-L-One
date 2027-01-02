import { useId } from "react";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";

/**
 * Asks why an order line's price is below the quoted or approved one (docs/sales.md, "A price
 * below the quoted one"), and says what happens to it.
 */
export function PriceCutReason({
  from,
  needsApproval,
  value,
  onChange,
}: {
  /** The price on file, as text. */
  readonly from: string;
  /** Why an approver must agree first; null when none must, undefined while nobody has worked it out. */
  readonly needsApproval: string | null | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Labelled
      tight
      id={id}
      label={<>Why the price is below {from}</>}
      className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5"
    >
      <Input
        id={id}
        value={value}
        maxLength={200}
        aria-describedby={`${id}-what`}
        className="bg-background text-foreground"
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}-what`} className="text-xs">
        Kept on the order and sent to the people who approve quotes.{" "}
        {needsApproval === undefined
          ? "Under the quotes' minimum margin, the line keeps the price on file until one of them approves."
          : needsApproval !== null &&
            `One of them has to approve it first, because ${needsApproval}: until then the line is at ${from}.`}
      </p>
    </Labelled>
  );
}
