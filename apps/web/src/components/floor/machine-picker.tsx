import { useAtomValue } from "@effect/atom-react";
import { isHandWork } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, FactoryIcon, TriangleAlertIcon } from "lucide-react";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeCause } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { runningTimersAtom } from "@/rpc/floor";
import { machinesAtom } from "@/rpc/production";
import { kindSolid, pauseLabel, timerLabel } from "./kinds";
import { lastKnown } from "./live";
import { bigButton, pressCard } from "./touch";

/** First use of a tablet: which machine is it mounted at? */
export function MachinePicker({
  current,
  onPick,
}: {
  /** The machine this tablet was at, which comes first. */
  readonly current: string | null;
  readonly onPick: (machineCode: string) => void;
}) {
  const machines = useAtomValue(machinesAtom);
  const timers = lastKnown(useAtomValue(runningTimersAtom))?.value ?? [];
  // A planning line is one machine on the floor: the Jumbo's small, medium and large share a
  // tablet. Hand work is booked by crew, not timed, so it has no tablet.
  const all = AsyncResult.isSuccess(machines) ? machines.value : [];
  const lineOf = (code: string) => all.find((m) => m.code === code)?.planningResourceCode ?? code;
  const here = current === null ? null : lineOf(current);
  const timed = all
    .filter((m) => m.planningResourceCode === null && !isHandWork(m.capabilities))
    .map((m) => ({
      ...m,
      carries: all.filter((c) => c.planningResourceCode === m.code).map((c) => c.code),
    }))
    .sort((a, b) => Number(b.code === here) - Number(a.code === here));
  return (
    <main
      data-floor
      className="mx-auto flex min-h-dvh max-w-[100rem] touch-manipulation flex-col gap-6 p-4 select-none sm:p-6"
    >
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-[-0.02em]">Shop floor</h1>
          <p className="text-muted-foreground mt-1 text-lg">
            Which machine is this tablet at? It is remembered on this device.
          </p>
        </div>
        <Button variant="outline" className={cn(bigButton, "bg-card h-14 px-5")} asChild>
          <Link to="/production">
            <ArrowLeftIcon />
            Office
          </Link>
        </Button>
      </header>
      {AsyncResult.isFailure(machines) ? (
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load the machines"
          description={describeCause(machines.cause)}
        />
      ) : !AsyncResult.isSuccess(machines) ? (
        <Skeleton className="h-80 rounded-xl" />
      ) : timed.length === 0 ? (
        <EmptyMessage icon={FactoryIcon} title="No machines are set up" />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
          {timed.map((machine) => {
            const timer = timers.find((t) => lineOf(t.machineCode) === machine.code);
            return (
              <button
                key={machine.code}
                type="button"
                onClick={() => onPick(machine.code)}
                className={cn(
                  pressCard,
                  "flex min-h-40 flex-col items-start justify-between gap-3 p-5",
                  machine.code === here && "ring-primary ring-2",
                )}
              >
                <span>
                  {machine.code === here && (
                    <span className="text-muted-foreground block text-base font-medium">
                      This tablet
                    </span>
                  )}
                  <span className="block font-mono text-3xl font-semibold">{machine.code}</span>
                  <span className="text-muted-foreground block text-lg">{machine.description}</span>
                  {machine.carries.length > 0 && (
                    <span className="text-muted-foreground block text-base">
                      With <span className="font-mono">{machine.carries.join(", ")}</span>
                    </span>
                  )}
                </span>
                {timer && (
                  <span
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-base font-medium",
                      timer.pausedAt === null
                        ? kindSolid[timer.kind]
                        : "bg-warning-soft text-warning-ink",
                    )}
                  >
                    {timer.pausedAt === null ? timerLabel(timer) : pauseLabel(timer)} · job{" "}
                    {timer.woNo}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </main>
  );
}
