import { useAtomValue } from "@effect/atom-react";
import type { Supplier } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { suppliersAtom } from "@/rpc/suppliers";

/** Stands for "no supplier picked" in the select, which cannot hold an empty value. */
const ANY = "__any__";

/**
 * Picks one supplier by name. With `anyLabel`, the first choice is "any supplier" and picking
 * it gives "".
 */
export function SupplierSelect({
  id,
  value,
  onChange,
  anyLabel,
  placeholder = "Choose a supplier",
  label,
}: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (code: string) => void;
  readonly anyLabel?: string;
  readonly placeholder?: string;
  /** Accessible name when no visible label points at `id`. */
  readonly label?: string;
}) {
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(suppliersAtom),
    () => [] as ReadonlyArray<Supplier>,
  ).filter((s) => !s.inactive || s.code === value);
  return (
    <Select
      value={value === "" && anyLabel ? ANY : value}
      onValueChange={(v) => onChange(v === ANY ? "" : v)}
    >
      <SelectTrigger id={id} className="w-full" aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {anyLabel && <SelectItem value={ANY}>{anyLabel}</SelectItem>}
        {suppliers.map((s) => (
          <SelectItem key={s.code} value={s.code}>
            {s.name} ({s.code})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
