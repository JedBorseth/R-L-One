import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { SelectFilter } from "@/components/filters";
import { machinesAtom } from "@/rpc/production";
import { type DateRange, DateRangeFilter, rangeText, reportRange } from "./report-filters";

/** The date range and machine every production report filters on, from the URL. */
export interface ProductionReportSearch extends DateRange {
  readonly machine?: string | undefined;
}

/** The report input for the range and machine in `search`. */
export const reportInput = (search: ProductionReportSearch) => ({
  ...reportRange(search),
  ...(search.machine ? { machineCode: search.machine } : {}),
});

/** The range and machine, for the printed parameters. */
export const productionParameters = (search: ProductionReportSearch) =>
  [
    ["Dates", rangeText(reportRange(search))],
    ["Machine", search.machine ?? "All"],
  ] as const;

/** A filter over a table of codes, each with what it stands for. */
export function CodeFilter({
  label,
  allLabel,
  atom,
  value,
  onChange,
}: {
  readonly label: string;
  readonly allLabel: string;
  readonly atom: Atom.Atom<
    AsyncResult.AsyncResult<
      ReadonlyArray<{ readonly code: string; readonly description: string }>,
      unknown
    >
  >;
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const result = useAtomValue(atom);
  const codes = AsyncResult.isSuccess(result) ? result.value : [];
  const options = codes.map((c): readonly [string, string] => [
    c.code,
    `${c.code} ${c.description}`,
  ]);
  // Keep a code in the URL selectable while the list loads.
  if (value && !codes.some((c) => c.code === value)) options.unshift([value, value]);
  return <SelectFilter {...{ label, allLabel, value, options, onChange }} />;
}

/** From, To and Machine; none of it prints. */
export function ProductionFilters({
  search,
  setSearch,
}: {
  readonly search: ProductionReportSearch;
  readonly setSearch: (patch: ProductionReportSearch) => void;
}) {
  return (
    <>
      <DateRangeFilter labels={["From", "To"]} range={reportRange(search)} onChange={setSearch} />
      <ClientOnly
        fallback={
          <SelectFilter label="Machine" value={undefined} options={[]} onChange={() => {}} />
        }
      >
        <CodeFilter
          label="Machine"
          allLabel="All machines"
          atom={machinesAtom}
          value={search.machine}
          onChange={(machine) => setSearch({ machine })}
        />
      </ClientOnly>
    </>
  );
}
