import { useAtomValue } from "@effect/atom-react";
import type { SupplierDeliveries, SupplierOnTime } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { useSortedRows } from "@/components/data-table/sort-heading";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { addDays, formatInteger, formatPercent } from "@/lib/format";
import { prefetchOn } from "@/lib/prefetch-routes";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { supplierOnTimeQuery } from "@/rpc/purchasing";

/** How many suppliers show before "Show all". */
const SHOWN = 6;
/** Below this share a figure is flagged, as On-time shipping is. */
const WARN_BELOW = 0.85;

const days = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 });
const formatDays = (value: number | null) => (value === null ? "—" : days.format(value));
const formatRate = (rate: number | null) => (rate === null ? "—" : formatPercent(rate));
const warn = (rate: number | null) => rate !== null && rate < WARN_BELOW && "text-warning-ink";

const ofLines = (d: SupplierDeliveries) =>
  d.judged === 0
    ? "Nothing due or received"
    : `${formatInteger(d.onTime)} of ${formatInteger(d.judged)} ${d.judged === 1 ? "line" : "lines"}`;

/** What counts, in short; the help page has the whole rule. */
const RULE =
  "A line counts on its last delivery, once it's all in. Overdue lines still to come count as late now. Lines with no due date count only towards days to deliver.";

/** How suppliers deliver to us against their due dates, worst first. */
export function SupplierOnTimePanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("supplierOnTime"), () => supplierOnTimeQuery(today)));
  const figures = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (figures === null) return null;
  return (
    <Panel
      title="Supplier on-time"
      description="Purchase order lines received on or before their due date"
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-6 text-center text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : figures ? (
        <Figures figures={figures} today={today} />
      ) : (
        <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-64 w-full" />
      )}
    </Panel>
  );
}

function Figures({ figures, today }: { readonly figures: SupplierOnTime; readonly today: string }) {
  const [all, setAll] = useState(false);
  const { thisMonth, lastMonth, suppliers } = figures;
  const sort = useSortedRows(suppliers, {
    Supplier: (s) => s.supplierName,
    "Lines in": (s) => s.received,
    "On time": (s) => s.rate,
    "Avg days late": (s) => s.avgDaysLate,
    "Avg days to deliver": (s) => s.avgDaysToDeliver,
    Overdue: (s) => s.overdue,
  });
  const shown = all ? sort.rows : sort.rows.slice(0, SHOWN);
  const overdueTo = addDays(today, -1);
  const anyOverdue = suppliers.some((s) => s.overdue > 0);
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-4">
        {(
          [
            ["This month", thisMonth],
            ["Last month", lastMonth],
          ] as const
        ).map(([label, period]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
            <dd
              className={cn(
                "mt-1 text-2xl font-semibold tracking-tight tabular",
                warn(period.rate),
              )}
            >
              {formatRate(period.rate)}
            </dd>
            <dd className="text-muted-foreground mt-0.5 text-xs">
              {ofLines(period)}
              {period.overdue > 0 && <>, {formatInteger(period.overdue)} overdue</>}
            </dd>
          </div>
        ))}
      </dl>
      {suppliers.length > 0 && (
        <Table aria-label="Suppliers, worst on time first">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-0" {...sort.th("Supplier")} />
              <TableHead className="text-right" {...sort.th("Lines in", true)} />
              <TableHead className="text-right" {...sort.th("On time", true)} />
              <TableHead
                className="text-right whitespace-normal"
                {...sort.th("Avg days late", true)}
              />
              <TableHead
                className={cn("text-right whitespace-normal", !anyOverdue && "pr-0")}
                {...sort.th("Avg days to deliver", true)}
              />
              {anyOverdue && (
                <TableHead className="pr-0 text-right" {...sort.th("Overdue", true)} />
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((s) => (
              <TableRow key={s.supplierCode}>
                <TableCell className="max-w-28 pl-0 sm:max-w-48">
                  <Link
                    to="/suppliers/$code"
                    params={{ code: s.supplierCode }}
                    title={s.supplierName}
                    className="block truncate font-medium hover:underline"
                    {...prefetchOn("/suppliers/$code", { code: s.supplierCode })}
                  >
                    {s.supplierName}
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular">{formatInteger(s.received)}</TableCell>
                <TableCell className={cn("text-right font-medium tabular", warn(s.rate))}>
                  {formatRate(s.rate)}
                </TableCell>
                <TableCell className="text-right tabular">{formatDays(s.avgDaysLate)}</TableCell>
                <TableCell className={cn("text-right tabular", !anyOverdue && "pr-0")}>
                  {formatDays(s.avgDaysToDeliver)}
                </TableCell>
                {anyOverdue && (
                  <TableCell className="pr-0 text-right tabular">
                    {s.overdue > 0 ? (
                      <Link
                        to="/po-lines"
                        search={{ supplier: s.supplierCode, dueTo: overdueTo }}
                        className="text-critical-ink hover:underline"
                        aria-label={`${formatInteger(s.overdue)} overdue`}
                      >
                        {formatInteger(s.overdue)}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {suppliers.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground -ml-2 h-7 px-2"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${suppliers.length} suppliers`}
        </Button>
      )}
      <p className="text-muted-foreground text-xs">
        Suppliers are over both months, worst first. {RULE}
      </p>
    </div>
  );
}

/** The same figures for one supplier, on its page. */
export function SupplierDeliveriesPanel({
  code,
  today,
}: {
  readonly code: string;
  readonly today: string;
}) {
  const result = useAtomValue(supplierOnTimeQuery(today, code));
  const figures = AsyncResult.isSuccess(result) ? result.value : undefined;
  const both = figures?.suppliers[0];
  return (
    <Panel title="On-time deliveries" description="Last month and this month so far">
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-2 text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : !figures ? (
        <Skeleton className="h-20" />
      ) : !both ? (
        <p className="text-muted-foreground text-sm">
          Nothing received since the start of last month, and nothing overdue.
        </p>
      ) : (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure
              label="On time"
              value={formatRate(both.rate)}
              detail={`${ofLines(both)}. This month ${formatRate(figures.thisMonth.rate)}, last month ${formatRate(figures.lastMonth.rate)}`}
              className={warn(both.rate)}
            />
            <Figure
              label="Lines received"
              value={formatInteger(both.received)}
              detail={
                both.overdue > 0
                  ? `${formatInteger(both.overdue)} overdue, not all in`
                  : "None overdue"
              }
            />
            <Figure
              label="Avg days late"
              value={formatDays(both.avgDaysLate)}
              detail={both.avgDaysLate === null ? "Nothing late" : "When late"}
            />
            <Figure
              label="Avg days to deliver"
              value={formatDays(both.avgDaysToDeliver)}
              detail="From ordering to the last delivery"
            />
          </dl>
          <p className="text-muted-foreground text-xs">{RULE}</p>
        </div>
      )}
    </Panel>
  );
}

function Figure({
  label,
  value,
  detail,
  className,
}: {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly className?: string | false;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className={cn("mt-1 text-xl font-semibold tracking-[-0.02em] tabular", className)}>
        {value}
      </dd>
      <dd className="text-muted-foreground mt-0.5 text-xs">{detail}</dd>
    </div>
  );
}
