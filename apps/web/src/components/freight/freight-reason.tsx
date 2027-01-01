import { type FreightTerms, othersPayFreight, othersPayFreightText } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Whether billing `amount` of freight under these terms needs a reason (`othersPayFreight`). */
export const needsFreightReason = (
  terms: FreightTerms | null | undefined,
  amount: number | null | undefined,
) => terms != null && othersPayFreight(terms) && (amount ?? 0) > 0;

/**
 * Warns that somebody else pays the carrier of a load whose invoice is to bill freight, and asks
 * why it is billed all the same.
 */
export function FreightReason({
  terms,
  value,
  onChange,
}: {
  readonly terms: FreightTerms;
  readonly value: string;
  readonly onChange: (reason: string) => void;
}) {
  return (
    <div
      className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3.5 py-3 text-sm"
      data-testid="freight-reason"
    >
      <p className="flex gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        {othersPayFreightText(terms)}.
      </p>
      <Label htmlFor="freight-reason">Why bill it all the same?</Label>
      <Input
        id="freight-reason"
        className="bg-background text-foreground"
        value={value}
        maxLength={500}
        placeholder="e.g. They asked us to arrange it and bill them"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
