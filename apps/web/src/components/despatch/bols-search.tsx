import { useId } from "react";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";
import { DateFilter, SearchFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";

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

/** The part of a screen's URL a filter reads and changes. */
interface Filters<K extends keyof BolsSearch> {
  readonly search: Pick<BolsSearch, K>;
  readonly setSearch: (patch: Pick<BolsSearch, K>) => void;
}

/** A typed order or BOL number; undefined while it isn't one. */
export const positive = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function NumberFilter({
  value,
  onChange,
  ...filter
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly className: string;
  readonly value: number | undefined;
  readonly onChange: (no: number | undefined) => void;
}) {
  return (
    <SearchFilter
      {...filter}
      value={value ? String(value) : ""}
      onChange={(typed) => onChange(positive(typed))}
    />
  );
}

/** The days shipped: from, to, and the usual periods. */
export function DaysFilter({
  from,
  to = "To",
  search,
  setSearch,
}: Filters<"from" | "to"> & {
  /** What the first and the last day are called. */
  readonly from: string;
  readonly to?: string;
}) {
  return (
    <>
      <DateFilter label={from} value={search.from} onChange={(day) => setSearch({ from: day })} />
      <DateFilter label={to} value={search.to} onChange={(day) => setSearch({ to: day })} />
      <PeriodFilter
        from={search.from}
        to={search.to}
        onChange={setSearch}
        onClear={() => setSearch({ from: undefined, to: undefined })}
      />
    </>
  );
}

export function CustomerFilter({ search, setSearch }: Filters<"customer">) {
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
