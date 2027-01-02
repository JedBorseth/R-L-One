import { DateFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";

interface Range {
  readonly from: string | undefined;
  readonly to: string | undefined;
}

/** A list's From and To boxes, and the period that fills in or clears both. */
export function DateRangeFilter({
  label,
  from,
  to,
  onChange,
  period,
}: Range & {
  /** What the dates are of: "Due" for "Due from" and "Due to". */
  readonly label: string;
  readonly onChange: (range: Range) => void;
  readonly period?: string;
}) {
  return (
    <>
      <DateFilter
        label={`${label} from`}
        value={from}
        onChange={(next) => onChange({ from: next, to })}
      />
      <DateFilter
        label={`${label} to`}
        value={to}
        onChange={(next) => onChange({ from, to: next })}
      />
      <PeriodFilter
        from={from}
        to={to}
        onChange={onChange}
        onClear={() => onChange({ from: undefined, to: undefined })}
        {...(period === undefined ? {} : { label: period })}
      />
    </>
  );
}
