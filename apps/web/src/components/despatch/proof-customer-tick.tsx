import type { DespatchDetail } from "@rl-one/domain";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * Whether a new upload starts out shown to the customer: yes, except for goods a supplier
 * shipped straight to them, whose paperwork may name the supplier.
 */
export const customerSeesByDefault = (d: Pick<DespatchDetail, "lines">): boolean =>
  !d.lines.some((l) => l.dropShip);

/** Lets the customer open the uploaded file from their order-status page, or keeps it here. */
export function ProofCustomerTick({
  id,
  checked,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <Label htmlFor={id} className="text-sm font-normal">
        The customer can open it from their order-status page
      </Label>
    </div>
  );
}
