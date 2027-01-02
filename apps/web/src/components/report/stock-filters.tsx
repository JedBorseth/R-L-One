import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CustomerFilter } from "@/components/account-filter";
import { SearchFilter, SelectFilter } from "@/components/filters";
import { locationCodesAtom } from "@/rpc/stock";

interface LocationFilterProps {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}

/** A stock location filter over the location code table. */
export function LocationFilter(props: LocationFilterProps) {
  const { value } = props;
  return (
    <ClientOnly
      fallback={<SelectFilter label="Location" options={value ? [value] : []} {...props} />}
    >
      <LoadedLocationFilter {...props} />
    </ClientOnly>
  );
}

function LoadedLocationFilter(props: LocationFilterProps) {
  const codes = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const options = codes
    .filter((c) => c.active || c.code === props.value)
    .map((c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const);
  return <SelectFilter label="Location" options={options} {...props} />;
}

/** A customer code typed into a filter, if it can be one (letters and digits, 1-10). */
export const accountCode = (value: string | undefined) =>
  value && /^[A-Z0-9]{1,10}$/.test(value) ? value : undefined;

/** Which parts a stock report covers, as its address keeps them. */
interface PartsSearch {
  readonly customer?: string | undefined;
  readonly location?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly style?: string | undefined;
}
interface PartsFilterProps {
  readonly search: PartsSearch;
  readonly setSearch: (patch: PartsSearch) => void;
}

/** Kept in capitals, as part and style numbers are. */
const capitals = (typed: string) => typed.trim().toUpperCase() || undefined;

/** "From part" and "To part": the report's part number range. */
export function PartRangeFilter({ search, setSearch }: PartsFilterProps) {
  return (
    <>
      <SearchFilter
        label="From part"
        value={search.from ?? ""}
        placeholder="First part number"
        className="grid w-full gap-1.5 sm:w-40"
        onChange={(next) => setSearch({ from: capitals(next) })}
      />
      <SearchFilter
        label="To part"
        value={search.to ?? ""}
        placeholder="Last part number"
        className="grid w-full gap-1.5 sm:w-40"
        onChange={(next) => setSearch({ to: capitals(next) })}
      />
    </>
  );
}

/** Whose finished parts, where, their number range and box style. */
export function FinishedPartsFilter({
  search,
  setSearch,
  withLocation = false,
}: PartsFilterProps & { readonly withLocation?: boolean }) {
  return (
    <>
      <CustomerFilter value={search.customer} onChange={(customer) => setSearch({ customer })} />
      {withLocation && (
        <LocationFilter value={search.location} onChange={(location) => setSearch({ location })} />
      )}
      <PartRangeFilter search={search} setSearch={setSearch} />
      <SearchFilter
        label="Style"
        value={search.style ?? ""}
        placeholder="Style number"
        className="grid w-full gap-1.5 sm:w-32"
        onChange={(next) => setSearch({ style: capitals(next) })}
      />
    </>
  );
}

/** The RPC payload for the parts filtered on. */
export const partsPayload = ({ customer, location, from, to, style }: PartsSearch) => {
  const customerCode = accountCode(customer);
  return {
    ...(customerCode ? { customerCode } : {}),
    ...(location ? { locationCode: location } : {}),
    ...(from ? { partFrom: from } : {}),
    ...(to ? { partTo: to } : {}),
    ...(style ? { styleNo: style } : {}),
  };
};

/** The same as words, to print. */
export const partsCriteria = ({ customer, location, from, to, style }: PartsSearch) => {
  const customerCode = accountCode(customer);
  const range = from && to ? `${from} to ${to}` : from ? `from ${from}` : to && `to ${to}`;
  return [
    customerCode && `Customer ${customerCode}`,
    location && `Location ${location}`,
    range && `Parts ${range}`,
    style && `Style ${style}`,
  ].filter((words) => words !== undefined && words !== "");
};
