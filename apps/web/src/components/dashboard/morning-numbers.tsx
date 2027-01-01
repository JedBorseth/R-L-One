import { useAtomValue } from "@effect/atom-react";
import type { MorningNumbers } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowRightIcon,
  FileCheckIcon,
  GaugeIcon,
  type LucideIcon,
  RotateCcwIcon,
  TimerOffIcon,
  TruckIcon,
  WalletIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { carriedOverText } from "@/components/despatch/on-time-share";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInteger, formatMoney, formatMoneyCompact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { morningNumbersQuery } from "@/rpc/dashboard";

const hours = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 });
const formatHours = (value: number) => `${hours.format(value)} h`;

/** Below this share a figure is flagged, as rl-erp flags on-time shipping and efficiency. */
const WARN_BELOW = 0.85;

/**
 * The owner's morning numbers (rl-erp's home screen): on-time shipping, downtime this week,
 * quotes won, plant efficiency, revenue per labour hour against its target, and what making
 * goods again cost in material. The server
 * leaves out what the user may not see (`redactMorningNumbers`), and so does this.
 */
export function MorningNumbersSection({
  today,
  allowed,
}: {
  readonly today: string;
  /** Whether the user may call `morningNumbers`. */
  readonly allowed: boolean;
}) {
  const result = useAtomValue(queryIf(allowed, () => morningNumbersQuery(today)));
  if (!allowed) return null;
  const numbers = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (AsyncResult.isFailure(result)) return null;
  return (
    <section aria-labelledby="morning-numbers" className="space-y-3">
      <h2 id="morning-numbers" className="text-sm font-semibold">
        Morning numbers
      </h2>
      {/*
        One column on a phone, three on a laptop, all in a row on a wide screen. Without redos
        there are five, and revenue spans two on a laptop.
      */}
      <div
        className={cn(
          "grid gap-4 sm:grid-cols-2 lg:grid-cols-3",
          numbers?.redos ? "2xl:grid-cols-6" : "2xl:grid-cols-5",
        )}
      >
        {numbers ? <Tiles numbers={numbers} today={today} /> : <TileSkeletons />}
      </div>
    </section>
  );
}

function Tiles({ numbers, today }: { readonly numbers: MorningNumbers; readonly today: string }) {
  const { onTime, downtime, quotesWon, efficiency, revenuePerLabourHour: rph, redos } = numbers;
  const carried = onTime?.week.carriedOver ?? 0;
  const ownLate = (onTime?.week.overdue ?? 0) - carried;
  const carriedIn = onTime?.month.carriedOver ?? 0;
  return (
    <>
      {onTime && (
        <Tile
          label="On-time shipping"
          period="this week"
          icon={TruckIcon}
          link={{ to: "/reports/on-time-shipping", search: { from: onTime.week.from, to: today } }}
          value={onTime.week.rate === null ? "—" : formatPercent(onTime.week.rate)}
          warn={onTime.week.rate !== null && onTime.week.rate < WARN_BELOW}
        >
          <p>
            {onTime.week.rate === null
              ? "Nothing of this week's to count yet"
              : `${formatInteger(onTime.week.onTime)} of ${formatInteger(onTime.week.delivered + onTime.week.overdue)} on or before due`}
          </p>
          {ownLate > 0 && <p>{formatInteger(ownLate)} late and not all shipped, counted as late</p>}
          {carried > 0 && <p>{carriedOverText(carried, onTime.week.from)}</p>}
          <p>
            This month{" "}
            {onTime.month.rate === null ? (
              "—"
            ) : (
              <span className="text-foreground font-medium">
                {formatPercent(onTime.month.rate)}
              </span>
            )}{" "}
            {onTime.month.rate !== null &&
              `(${formatInteger(onTime.month.onTime)}/${formatInteger(onTime.month.delivered + onTime.month.overdue)})`}
            {carriedIn > 0 && ` · ${carriedOverText(carriedIn, onTime.month.from)}`}
          </p>
        </Tile>
      )}
      <Tile
        label="Downtime"
        period="this week"
        icon={TimerOffIcon}
        link={{ to: "/reports/downtime", search: { from: downtime.from, to: today } }}
        value={formatHours(downtime.hours)}
      >
        {downtime.topReason ? (
          <>
            <p>
              Top reason:{" "}
              <span className="text-foreground font-medium">{downtime.topReason.description}</span>{" "}
              {formatHours(downtime.topReason.hours)}
            </p>
            {downtime.worstMachine && (
              <p>
                Worst machine:{" "}
                <span className="text-foreground font-medium">
                  {downtime.worstMachine.code} {downtime.worstMachine.description}
                </span>{" "}
                {formatHours(downtime.worstMachine.hours)}
              </p>
            )}
          </>
        ) : (
          <p>No down hours booked</p>
        )}
      </Tile>
      {quotesWon && (
        <Tile
          label="Quotes won"
          period="this week"
          icon={FileCheckIcon}
          link={{
            to: "/quotes",
            search: { tab: "won", wonFrom: quotesWon.week.from, wonTo: today },
          }}
          value={formatInteger(quotesWon.week.count)}
          unit={quotesWon.week.count > 0 ? formatMoneyCompact(quotesWon.week.value) : undefined}
        >
          <p>
            This month {formatInteger(quotesWon.month.count)} ·{" "}
            {formatMoneyCompact(quotesWon.month.value)}
          </p>
          <p>Valued at each quote's largest break</p>
        </Tile>
      )}
      <Tile
        label="Efficiency"
        period="last 7 days"
        icon={GaugeIcon}
        link={{
          to: "/reports/production-efficiency",
          search: { from: efficiency.from, to: efficiency.to },
        }}
        value={efficiency.rate === null ? "—" : formatPercent(efficiency.rate)}
        warn={efficiency.rate !== null && efficiency.rate < WARN_BELOW}
      >
        {efficiency.operations === 0 ? (
          <p>No job steps with both a standard time and hours booked</p>
        ) : (
          <>
            <p>
              {formatHours(efficiency.standardHours)} standard vs{" "}
              {formatHours(efficiency.actualHours)} booked
            </p>
            <p>
              {formatInteger(efficiency.operations)} job{" "}
              {efficiency.operations === 1 ? "step" : "steps"} with a standard and hours
            </p>
          </>
        )}
      </Tile>
      {rph && <RevenueTile rph={rph} today={today} wide={!redos} />}
      {redos && (
        <Tile
          label="Redo material"
          period="this week"
          icon={RotateCcwIcon}
          link={{ to: "/reports/redo-cost", search: { from: redos.week.from, to: today } }}
          value={formatMoney(redos.week.material)}
        >
          <p>{redoJobs(redos.week.jobs)} making goods again</p>
          <p>
            This month {formatMoney(redos.month.material)} · {redoJobs(redos.month.jobs)}
          </p>
        </Tile>
      )}
    </>
  );
}

const redoJobs = (jobs: number) => `${formatInteger(jobs)} ${jobs === 1 ? "job" : "jobs"}`;

function RevenueTile({
  rph,
  today,
  wide,
}: {
  readonly rph: NonNullable<MorningNumbers["revenuePerLabourHour"]>;
  readonly today: string;
  /** Two columns wide, to fill its row. */
  readonly wide: boolean;
}) {
  const { value, target } = rph;
  const max = Math.max((target ?? 0) * 1.5, (value ?? 0) * 1.1, 1);
  const onTarget = value !== null && target !== null && value >= target;
  return (
    <Tile
      label="Revenue per labour hour"
      period="month to date"
      icon={WalletIcon}
      link={{ to: "/invoices", search: { from: rph.from, to: today } }}
      {...(wide ? { className: "sm:col-span-2 lg:col-span-2 2xl:col-span-1" } : {})}
      value={value === null ? "—" : formatMoney(value)}
      badge={
        value === null || target === null ? undefined : onTarget ? (
          <span className="bg-success-soft text-success-ink rounded-md px-1.5 py-0.5">
            On target
          </span>
        ) : (
          <span className="bg-critical-soft text-critical-ink rounded-md px-1.5 py-0.5">
            Below target
          </span>
        )
      }
    >
      {target !== null && (
        <div
          role="img"
          aria-label={`${value === null ? "No value" : formatMoney(value)} per labour hour against a target of ${formatMoney(target)}`}
          className="bg-muted relative my-1 h-1.5 rounded-full"
        >
          <span
            className={cn(
              "absolute inset-y-0 left-0 rounded-full",
              onTarget ? "bg-success" : "bg-critical",
            )}
            style={{ width: `${Math.min(100, ((value ?? 0) / max) * 100)}%` }}
          />
          <span
            className="bg-foreground absolute -top-1 h-3.5 w-0.5"
            style={{ left: `${(target / max) * 100}%` }}
          />
        </div>
      )}
      <p>
        {target === null ? "No target set" : `Target ${formatMoney(target)}`} ·{" "}
        {formatMoneyCompact(rph.revenue)} ÷ {formatHours(rph.labourHours)}
      </p>
      <p>Invoices issued up to today, less credit notes, as in Sales this month</p>
    </Tile>
  );
}

function Tile({
  label,
  period,
  icon: Icon,
  link,
  value,
  unit,
  badge,
  warn = false,
  className,
  children,
}: {
  readonly label: string;
  readonly period: string;
  readonly icon: LucideIcon;
  readonly link: LinkProps;
  readonly value: string;
  readonly unit?: string | undefined;
  readonly badge?: ReactNode;
  /** Show the value in the warning colour. */
  readonly warn?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Link
      {...link}
      aria-label={`${label}, ${period}: ${value}`}
      className={cn(
        "bg-card text-card-foreground shadow-card hover:bg-muted/40 group flex flex-col rounded-xl p-5 transition-colors",
        className,
      )}
    >
      <div className="text-muted-foreground flex items-start gap-2 text-[13px] font-medium">
        <Icon className="mt-0.5 size-4 shrink-0" />
        <span>
          {label} <span className="font-normal">· {period}</span>
        </span>
        <ArrowRightIcon className="mt-0.5 ml-auto size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span
          data-testid={`morning-${label}`}
          className={cn(
            "text-[1.75rem] leading-none font-semibold tracking-[-0.03em] tabular",
            warn && "text-warning-ink",
          )}
        >
          {value}
        </span>
        {unit && <span className="text-muted-foreground text-sm">{unit}</span>}
        {badge && <span className="ml-auto text-xs font-medium">{badge}</span>}
      </div>
      <div className="text-muted-foreground mt-3 space-y-0.5 text-xs">{children}</div>
    </Link>
  );
}

function TileSkeletons() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="bg-card shadow-card space-y-3 rounded-xl p-5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-3 w-40" />
        </div>
      ))}
    </>
  );
}
