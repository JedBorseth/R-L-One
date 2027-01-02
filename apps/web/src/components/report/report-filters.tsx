import type { IsoDate } from "@rl-one/domain";
import { DateFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import { date, todayIso } from "@/lib/format";

export interface DateRange {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/** The range a report covers: as OrderlineBOX, the first of this month to today by default. */
export const reportRange = (search: DateRange) => {
  const today = todayIso();
  return {
    from: (search.from ?? `${today.slice(0, 8)}01`) as IsoDate,
    to: (search.to ?? today) as IsoDate,
  };
};

/** "waste-2026-12-01-to-2026-12-14": a file named after the range its report covers. */
export const rangeFilename = (name: string, search: DateRange) => {
  const { from, to } = reportRange(search);
  return `${name}-${from}-to-${to}`;
};

/** "landed-costs-2026-12-14": a file named after the day its report was run. */
export const dayFilename = (name: string) => `${name}-${todayIso()}`;

/** "12/01/26 to 12/14/26", "from 12/01/26", or "Any". */
export const rangeText = ({ from, to }: DateRange) => {
  if (from && to) return from === to ? date(from) : `${date(from)} to ${date(to)}`;
  if (from) return `from ${date(from)}`;
  if (to) return `to ${date(to)}`;
  return "Any";
};

/** "Shipped from", "Shipped to" and the period both are. */
export function DateRangeFilter({
  label,
  labels = [`${label} from`, `${label} to`],
  range,
  onChange,
  clearable = false,
}: {
  readonly label?: string;
  readonly labels?: readonly [from: string, to: string];
  readonly range: DateRange;
  readonly onChange: (patch: DateRange) => void;
  readonly clearable?: boolean;
}) {
  const { from, to } = range;
  return (
    <>
      <DateFilter label={labels[0]} value={from} onChange={(next) => onChange({ from: next })} />
      <DateFilter label={labels[1]} value={to} onChange={(next) => onChange({ to: next })} />
      <PeriodFilter
        from={from}
        to={to}
        onChange={onChange}
        {...(clearable ? { onClear: () => onChange({ from: undefined, to: undefined }) } : {})}
      />
    </>
  );
}
