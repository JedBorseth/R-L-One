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
import { loaded, plural } from "@/components/dashboard/panel";
import { carriedOverText } from "@/components/despatch/on-time-share";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInteger, formatMoney, formatMoneyCompact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { morningNumbersQuery } from "@/rpc/dashboard";

const hours = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 });
const formatHours = (value: number) => `${hours.format(value)} h`;

const WARN_BELOW = 0.85;

/** A share, flagged when it is below what rl-erp flags on-time shipping and efficiency at. */
const rated = (rate: number | null) => ({
  value: rate === null ? "—" : formatPercent(rate),
  warn: rate !== null && rate < WARN_BELOW,
});

/**
 * The owner's morning numbers (rl-erp's home screen). The server leaves out what the user may
 * not see (`redactMorningNumbers`), and so does this.
 */
export function MorningNumbersSection({ today }: { readonly today: string }) {
  const result = useAtomValue(morningNumbersQuery(today));
  if (AsyncResult.isFailure(result)) return null;
  const numbers = loaded(result);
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
  return (
    <>
      {onTime && <OnTimeTile {...onTime} today={today} />}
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
              Top reason: <Strong>{downtime.topReason.description}</Strong>{" "}
              {formatHours(downtime.topReason.hours)}
            </p>
            {downtime.worstMachine && (
              <p>
                Worst machine:{" "}
                <Strong>
                  {downtime.worstMachine.code} {downtime.worstMachine.description}
                </Strong>{" "}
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
        {...rated(efficiency.rate)}
      >
        {efficiency.operations === 0 ? (
          <p>No job steps with both a standard time and hours booked</p>
        ) : (
          <>
            <p>
              {formatHours(efficiency.standardHours)} standard vs{" "}
              {formatHours(efficiency.actualHours)} booked
            </p>
            <p>{plural(efficiency.operations, "job step")} with a standard and hours</p>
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
          <p>{plural(redos.week.jobs, "job")} making goods again</p>
          <p>
            This month {formatMoney(redos.month.material)} · {plural(redos.month.jobs, "job")}
          </p>
        </Tile>
      )}
    </>
  );
}

const Strong = ({ children }: { readonly children: ReactNode }) => (
  <span className="text-foreground font-medium">{children}</span>
);

function OnTimeTile({
  week,
  month,
  today,
}: NonNullable<MorningNumbers["onTime"]> & { readonly today: string }) {
  const ownLate = week.overdue - week.carriedOver;
  return (
    <Tile
      label="On-time shipping"
      period="this week"
      icon={TruckIcon}
      link={{ to: "/reports/on-time-shipping", search: { from: week.from, to: today } }}
      {...rated(week.rate)}
    >
      <p>
        {week.rate === null
          ? "Nothing of this week's to count yet"
          : `${formatInteger(week.onTime)} of ${formatInteger(week.delivered + week.overdue)} on or before due`}
      </p>
      {ownLate > 0 && <p>{formatInteger(ownLate)} late and not all shipped, counted as late</p>}
      {week.carriedOver > 0 && <p>{carriedOverText(week.carriedOver, week.from)}</p>}
      <p>
        This month{" "}
        {month.rate === null ? (
          "— "
        ) : (
          <>
            <Strong>{formatPercent(month.rate)}</Strong>{" "}
            {`(${formatInteger(month.onTime)}/${formatInteger(month.delivered + month.overdue)})`}
          </>
        )}
        {month.carriedOver > 0 && ` · ${carriedOverText(month.carriedOver, month.from)}`}
      </p>
    </Tile>
  );
}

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
        value !== null &&
        target !== null && (
          <span
            className={cn(
              onTarget ? "bg-success-soft text-success-ink" : "bg-critical-soft text-critical-ink",
              "rounded-md px-1.5 py-0.5",
            )}
          >
            {onTarget ? "On target" : "Below target"}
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

const TileSkeletons = () =>
  [0, 1, 2, 3, 4].map((i) => (
    <div key={i} className="bg-card shadow-card space-y-3 rounded-xl p-5">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-7 w-20" />
      <Skeleton className="h-3 w-40" />
    </div>
  ));
