import { type ItemOrdering, REORDER_FREQUENCY_MAX } from "@rl-one/domain";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { NumberInput, QField } from "./fields";

const whole = (v: number | null) => (v === null || v < 1 ? null : Math.round(v));

/**
 * How the item is ordered: its minimum, how often and its lead time. On a quote, for the item it
 * becomes, and on the item. Three fields, for a grid.
 */
export function OrderingFields({
  value,
  onChange,
  disabled,
  className,
}: {
  readonly value: ItemOrdering;
  readonly onChange: (next: ItemOrdering) => void;
  readonly disabled: boolean;
  readonly className?: string;
}) {
  const id = useId();
  return (
    <>
      <NumberInput
        label="Minimum order"
        suffix="pcs"
        value={value.minQty}
        min={1}
        allowBlank
        placeholder="none"
        disabled={disabled}
        className={className}
        onChange={(v) => onChange({ ...value, minQty: whole(v) })}
      />
      <NumberInput
        label="Lead time"
        suffix="working days"
        value={value.leadTimeDays}
        min={1}
        allowBlank
        placeholder="none"
        inputClassName="pr-24"
        disabled={disabled}
        className={className}
        onChange={(v) => {
          const days = whole(v);
          onChange({ ...value, leadTimeDays: days === null ? null : Math.min(days, 365) });
        }}
      />
      <QField label="How often they order" htmlFor={id} className={className}>
        <Input
          id={id}
          className="h-9"
          value={value.reorderFrequency}
          maxLength={REORDER_FREQUENCY_MAX}
          disabled={disabled}
          placeholder="e.g. Monthly"
          onChange={(e) => onChange({ ...value, reorderFrequency: e.target.value })}
        />
      </QField>
    </>
  );
}
