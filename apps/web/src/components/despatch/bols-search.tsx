import { useId } from "react";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";

/** The BOLs screen's URL: both views share the customer, order and dates. */
export interface BolsSearch {
  readonly view?: "lines" | undefined;
  readonly customer?: string | undefined;
  readonly order?: number | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly q?: string | undefined;
  readonly status?: "confirmed" | "cancelled" | undefined;
  readonly proof?: "missing" | undefined;
  readonly problem?: "open" | undefined;
  readonly pickup?: "waiting" | undefined;
  readonly bol?: number | undefined;
  readonly style?: string | undefined;
  readonly late?: boolean | undefined;
  readonly boughtIn?: boolean | undefined;
  readonly show?: "value" | "weight" | undefined;
  readonly sort?: "date" | "note" | "order" | undefined;
}

export interface BolsViewProps {
  readonly search: BolsSearch;
  readonly setSearch: (patch: Partial<BolsSearch>) => void;
}

/** A typed order or BOL number; undefined while it isn't one. */
export const positive = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function CustomerFilter({ search, setSearch }: BolsViewProps) {
  const id = useId();
  return (
    <Labelled tight id={id} label="Customer" className="w-full sm:w-64">
      <CustomerPicker
        id={id}
        value={search.customer?.toUpperCase() ?? null}
        onChange={(customer) => setSearch({ customer: customer ?? undefined })}
        placeholder="All customers"
        noneLabel="All customers"
      />
    </Labelled>
  );
}
