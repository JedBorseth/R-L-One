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

/** A report's part number range and style, as kept in the page's search params. */
export interface PartRangeSearch {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly style?: string | undefined;
}

/** "From part" and "To part" filters (upper-cased as typed): the report's part number range. */
export function PartRangeFilter({
  value,
  onChange,
}: {
  readonly value: PartRangeSearch;
  readonly onChange: (patch: { from?: string | undefined; to?: string | undefined }) => void;
}) {
  return (
    <>
      <SearchFilter
        label="From part"
        value={value.from ?? ""}
        placeholder="First part number"
        className="grid w-full gap-1.5 sm:w-40"
        onChange={(next) => onChange({ from: next.trim().toUpperCase() || undefined })}
      />
      <SearchFilter
        label="To part"
        value={value.to ?? ""}
        placeholder="Last part number"
        className="grid w-full gap-1.5 sm:w-40"
        onChange={(next) => onChange({ to: next.trim().toUpperCase() || undefined })}
      />
    </>
  );
}

/** A box style filter (style number, upper-cased as typed): finished parts in that style. */
export function StyleFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  return (
    <SearchFilter
      label="Style"
      value={value ?? ""}
      placeholder="Style number"
      className="grid w-full gap-1.5 sm:w-32"
      onChange={(next) => onChange(next.trim().toUpperCase() || undefined)}
    />
  );
}

/** The RPC payload for a part range and style. */
export const partRangePayload = (search: PartRangeSearch, withStyle = true) => ({
  ...(search.from ? { partFrom: search.from } : {}),
  ...(search.to ? { partTo: search.to } : {}),
  ...(withStyle && search.style ? { styleNo: search.style } : {}),
});

/** The printed criteria for a part range and style. */
export const partRangeCriteria = (search: PartRangeSearch, withStyle = true) => [
  ...(search.from && search.to
    ? [`Parts ${search.from} to ${search.to}`]
    : search.from
      ? [`Parts from ${search.from}`]
      : search.to
        ? [`Parts to ${search.to}`]
        : []),
  ...(withStyle && search.style ? [`Style ${search.style}`] : []),
];
