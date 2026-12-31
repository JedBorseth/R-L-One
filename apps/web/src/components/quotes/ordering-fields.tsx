import { type ItemOrdering, REORDER_FREQUENCY_MAX } from "@rl-one/domain";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { NumberInput, QField } from "./fields";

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
        whole
        allowBlank
        placeholder="none"
        disabled={disabled}
        className={className}
        onChange={(minQty) => onChange({ ...value, minQty })}
      />
      <NumberInput
        label="Lead time"
        suffix="working days"
        value={value.leadTimeDays}
        min={1}
        max={365}
        whole
        allowBlank
        placeholder="none"
        inputClassName="pr-24"
        disabled={disabled}
        className={className}
        onChange={(leadTimeDays) => onChange({ ...value, leadTimeDays })}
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
