import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { chargeItemsAtom } from "@/rpc/invoices";

const TYPED = "__typed";

interface OrderCharge {
  readonly chargeType: string;
  readonly description: string;
  readonly value: string;
}

/**
 * What an order's charge changes to when `code` is picked for it: the item's name and price fill
 * in, unless something else was typed over the last one's.
 */
export const withChargeType = (
  charge: OrderCharge,
  code: string,
  items: ReadonlyArray<ReferenceCode>,
): Partial<OrderCharge> => {
  const priceOf = (item: ReferenceCode | undefined) =>
    typeof item?.attributes.price === "number" ? String(item.attributes.price) : "";
  const was = items.find((i) => i.code === charge.chargeType);
  const next = items.find((i) => i.code === code);
  const keepText = charge.description.trim() !== "" && charge.description !== was?.description;
  const keepValue = charge.value.trim() !== "" && charge.value !== priceOf(was);
  return {
    chargeType: code,
    ...(keepText || !next ? {} : { description: next.description || code }),
    ...(keepValue || priceOf(next) === "" ? {} : { value: priceOf(next) }),
  };
};

/**
 * The charge item an order's charge is (Setup > Codes), whose income account its invoice line
 * goes to. Nothing while there are no charge items.
 */
export function ChargeTypeSelect({
  charge,
  onChange,
  label,
  disabled = false,
}: {
  readonly charge: OrderCharge;
  readonly onChange: (change: Partial<OrderCharge>) => void;
  readonly label: string;
  readonly disabled?: boolean;
}) {
  const items = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  if (items.length === 0 && charge.chargeType === "") return null;
  return (
    <Select
      value={charge.chargeType || TYPED}
      disabled={disabled}
      onValueChange={(code) => onChange(withChargeType(charge, code === TYPED ? "" : code, items))}
    >
      <SelectTrigger className="w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TYPED}>Other charge</SelectItem>
        {charge.chargeType !== "" && !items.some((i) => i.code === charge.chargeType) && (
          <SelectItem value={charge.chargeType}>{charge.chargeType}</SelectItem>
        )}
        {items.map((i) => (
          <SelectItem key={i.code} value={i.code}>
            {i.description || i.code}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
