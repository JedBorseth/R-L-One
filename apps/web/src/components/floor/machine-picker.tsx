import { useAtomValue } from "@effect/atom-react";
import { isHandWork } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, FactoryIcon, TriangleAlertIcon } from "lucide-react";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { runningTimersAtom } from "@/rpc/floor";
import { machinesAtom } from "@/rpc/production";
import { kindPanel, timerLabel } from "./kinds";
import { lastKnown } from "./live";

/** First use of a tablet: which machine is it mounted at? */
export function MachinePicker({ onPick }: { readonly onPick: (machineCode: string) => void }) {
  const machines = useAtomValue(machinesAtom);
  const timers = lastKnown(useAtomValue(runningTimersAtom))?.value ?? [];
  // Hand work is booked by crew, not timed, so it has no tablet.
  const timed = AsyncResult.isSuccess(machines)
    ? machines.value.filter((m) => !isHandWork(m.capabilities))
    : [];
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-[-0.02em]">Shop floor</h1>
          <p className="text-muted-foreground mt-1 text-lg">
            Which machine is this tablet at? It is remembered on this device.
          </p>
        </div>
        <Button variant="outline" className="h-12 rounded-xl" asChild>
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
          description="Check the connection and reload the page."
        />
      ) : !AsyncResult.isSuccess(machines) ? (
        <Skeleton className="h-80 rounded-xl" />
      ) : timed.length === 0 ? (
        <EmptyMessage icon={FactoryIcon} title="No machines are set up" />
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {timed.map((machine) => {
            const timer = timers.find((t) => t.machineCode === machine.code);
            return (
              <button
                key={machine.code}
                type="button"
                onClick={() => onPick(machine.code)}
                className="bg-card shadow-card hover:bg-accent focus-visible:ring-ring/50 flex min-h-32 flex-col items-start justify-between gap-3 rounded-xl p-4 text-left outline-none focus-visible:ring-[3px]"
              >
                <span>
                  <span className="block font-mono text-2xl font-semibold">{machine.code}</span>
                  <span className="text-muted-foreground text-base">{machine.description}</span>
                </span>
                {timer && (
                  <span
                    className={cn(
                      "rounded-lg border-l-4 px-2 py-1 text-sm font-medium",
                      kindPanel[timer.kind],
                    )}
                  >
                    {timerLabel(timer)} · job {timer.woNo}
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
