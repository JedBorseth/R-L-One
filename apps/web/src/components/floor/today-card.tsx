import type { FloorMachine } from "@rl-one/domain";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { byDay, dayHeading, workLeft } from "./job-queue";
import { minutesText } from "./pace";
import { card } from "./touch";

/**
 * What the machine has booked today, by every operator and the office: how much was made and
 * where the time went.
 */
export function TodayCard({
  machine,
  className,
}: {
  readonly machine: FloorMachine;
  readonly className?: string;
}) {
  const { output } = machine;
  const hours = output.setupHours + output.runHours + output.downHours;
  const parts = [
    { label: "Setup", hours: output.setupHours, bar: "bg-floor-setup" },
    { label: "Run", hours: output.runHours, bar: "bg-floor-run" },
    { label: "Downtime", hours: output.downHours, bar: "bg-floor-down" },
  ];
  return (
    <section aria-label="Booked today" className={cn(card, "space-y-4 p-5", className)}>
      <h2 className="text-xl font-semibold tracking-[-0.01em]">Booked today</h2>
      <dl className="grid grid-cols-3 gap-3">
        <Stat label="Made" value={formatInteger(output.goodQty)} />
        <Stat label="Scrap" value={formatInteger(output.scrapQty)} />
        <Stat label="Steps done" value={formatInteger(output.finished)} />
      </dl>
      <div className="space-y-2">
        {/* Where the booked time went, in the timers' colours. */}
        <div
          className="bg-muted flex h-3 overflow-hidden rounded-full"
          role="img"
          aria-label={
            hours > 0
              ? parts.map((p) => `${p.label} ${minutesText(p.hours * 60)}`).join(", ")
              : "No time booked yet"
          }
        >
          {hours > 0 &&
            parts.map((p) => (
              <span
                key={p.label}
                className={p.bar}
                style={{ width: `${(p.hours / hours) * 100}%` }}
              />
            ))}
        </div>
        <dl className="grid grid-cols-3 gap-3">
          {parts.map((p) => (
            <div key={p.label}>
              <dt className="text-muted-foreground flex items-center gap-1.5 text-base">
                <span className={cn("size-2.5 rounded-full", p.bar)} aria-hidden />
                {p.label}
              </dt>
              <dd className="text-lg font-semibold tabular">{minutesText(p.hours * 60)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Stat({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-base">{label}</dt>
      <dd className="text-3xl font-semibold tracking-[-0.02em] tabular">{value}</dd>
    </div>
  );
}

/** The next working days' work on the machine, a line each. Nothing when none is planned. */
export function ComingUpCard({ machine }: { readonly machine: FloorMachine }) {
  const days = byDay(machine.upcoming).slice(0, 5);
  if (days.length === 0) return null;
  return (
    <section aria-label="Coming up" className={cn(card, "space-y-2 p-5")}>
      <h2 className="text-xl font-semibold tracking-[-0.01em]">Coming up</h2>
      <ul className="divide-border divide-y">
        {days.map(([day, jobs]) => {
          const left = workLeft(jobs);
          return (
            <li key={day} className="flex items-baseline justify-between gap-3 py-2 text-lg">
              <span className="font-medium">{dayHeading(day, machine.today)}</span>
              <span className="text-muted-foreground tabular">
                {jobs.length} {jobs.length === 1 ? "job" : "jobs"} ·{" "}
                {left.minutes > 0
                  ? `about ${minutesText(left.minutes)}`
                  : `${formatInteger(left.qty)} to run`}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
