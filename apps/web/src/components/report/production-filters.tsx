import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import { date, todayIso } from "@/lib/format";
import { machinesAtom } from "@/rpc/production";

/** The date range and machine every production report filters on, from the URL. */
export interface ProductionReportSearch {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly machine?: string | undefined;
}

/** The range a report covers: as OrderlineBOX, the first of this month to today by default. */
export const reportRange = (search: ProductionReportSearch) => {
  const today = todayIso();
  const to = (search.to ?? today) as IsoDate;
  const from = (search.from ?? `${today.slice(0, 8)}01`) as IsoDate;
  return { from, to };
};

/** The report input for the range and machine in `search`. */
export const reportInput = (search: ProductionReportSearch) => ({
  ...reportRange(search),
  ...(search.machine ? { machineCode: search.machine } : {}),
});

/** "12/01/26 to 12/14/26", for the printed parameters. */
export const rangeText = (search: ProductionReportSearch) => {
  const { from, to } = reportRange(search);
  return from === to ? date(from) : `${date(from)} to ${date(to)}`;
};

function MachineSelect({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const result = useAtomValue(machinesAtom);
  const machines = AsyncResult.isSuccess(result) ? result.value : [];
  const options: Array<readonly [string, string]> = machines.map((m) => [
    m.code,
    `${m.code} ${m.description}`,
  ]);
  // Keep a machine in the URL selectable while the list loads.
  if (value && !options.some(([code]) => code === value)) options.unshift([value, value]);
  return (
    <SelectFilter
      label="Machine"
      value={value}
      options={options}
      onChange={onChange}
      allLabel="All machines"
    />
  );
}

/** From, To and Machine, plus a report's own filters; none of it prints. */
export function ProductionReportFilters({
  search,
  setSearch,
  children,
}: {
  readonly search: ProductionReportSearch;
  readonly setSearch: (patch: Partial<ProductionReportSearch>) => void;
  readonly children?: ReactNode;
}) {
  const { from, to } = reportRange(search);
  return (
    <ListHead className="print:hidden">
      <FilterBar>
        <DateFilter label="From" value={from} onChange={(value) => setSearch({ from: value })} />
        <DateFilter label="To" value={to} onChange={(value) => setSearch({ to: value })} />
        <PeriodFilter from={from} to={to} onChange={setSearch} />
        <ClientOnly
          fallback={
            <SelectFilter label="Machine" value={undefined} options={[]} onChange={() => {}} />
          }
        >
          <MachineSelect value={search.machine} onChange={(machine) => setSearch({ machine })} />
        </ClientOnly>
        {children}
      </FilterBar>
    </ListHead>
  );
}
