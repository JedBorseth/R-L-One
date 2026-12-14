import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { SearchFilter, SelectFilter } from "@/components/filters";
import { locationCodesAtom } from "@/rpc/stock";

/** A stock location filter over the location code table. */
export function LocationFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const fallback = (
    <SelectFilter
      label="Location"
      value={value}
      options={value ? [value] : []}
      onChange={onChange}
    />
  );
  return (
    <ClientOnly fallback={fallback}>
      <LoadedLocationFilter value={value} onChange={onChange} />
    </ClientOnly>
  );
}

function LoadedLocationFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const codes = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []);
  const options = codes
    .filter((c) => c.active || c.code === value)
    .map((c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const);
  return <SelectFilter label="Location" value={value} options={options} onChange={onChange} />;
}

/** A customer account code filter (upper-cased as typed). */
export function CustomerCodeFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  return (
    <SearchFilter
      label="Customer"
      value={value ?? ""}
      placeholder="Account code"
      className="grid w-full gap-1.5 sm:w-40"
      onChange={(next) => onChange(next.trim().toUpperCase() || undefined)}
    />
  );
}

/** A customer code typed into a filter, if it can be one (letters and digits, 1-10). */
export const accountCode = (value: string | undefined) =>
  value && /^[A-Z0-9]{1,10}$/.test(value) ? value : undefined;
