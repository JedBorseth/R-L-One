import { Link } from "@tanstack/react-router";
import { GaugeIcon } from "lucide-react";
import { Fragment } from "react";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";

/**
 * Work whose run takes no time in the plan and costs no labour, because its machine came over
 * from the old system with no run speed. Only someone who knows the machine can give it one, so
 * these say so and lead to where it is set.
 */

/** A machine's code, linked to its settings for staff who may change them. */
export function MachineSetupLink({
  machineCode,
  className,
}: {
  readonly machineCode: string;
  readonly className?: string;
}) {
  const canEdit = useAccess().canCall("updateMachine");
  if (!canEdit) return <span className={className}>{machineCode}</span>;
  return (
    <Link
      to="/setup/machines"
      search={{ edit: machineCode }}
      aria-label={`Set the speed of ${machineCode}`}
      className={cn("underline underline-offset-4", className)}
    >
      {machineCode}
    </Link>
  );
}

/** "No speed set: JLP, JMP" on a machine's heading. Nothing when every machine has one. */
export function NoSpeedFlag({ machines }: { readonly machines: ReadonlyArray<string> }) {
  if (machines.length === 0) return null;
  return (
    <span
      data-no-speed=""
      title="Runs take no time in the plan until the machine has a run speed"
      className="text-warning-ink text-[11px] leading-snug font-medium"
    >
      <GaugeIcon className="mr-1 inline size-3 align-[-2px]" aria-hidden />
      No speed set:{" "}
      {machines.map((code, i) => (
        <Fragment key={code}>
          {i > 0 && ", "}
          <MachineSetupLink machineCode={code} className="font-mono" />
        </Fragment>
      ))}
    </span>
  );
}

/** Above the plan, or a job's steps: which machines, how many steps, and what to do about it. */
export function NoSpeedNotice({
  work,
  className,
}: {
  readonly work: ReadonlyArray<{ readonly machineCode: string; readonly steps: number }>;
  readonly className?: string;
}) {
  const canEdit = useAccess().canCall("updateMachine");
  if (work.length === 0) return null;
  const steps = work.reduce((sum, w) => sum + w.steps, 0);
  return (
    <div
      role="note"
      aria-label="No speed set"
      className={cn(
        "bg-warning-soft text-warning-ink flex items-start gap-3 rounded-xl px-4 py-3 text-sm",
        className,
      )}
    >
      <GaugeIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <span className="font-semibold">
          {formatInteger(steps)} step{steps === 1 ? " has" : "s have"} no run speed
        </span>
        , so {steps === 1 ? "its hours count" : "their hours count"} setup only and the plan looks
        lighter than it is:{" "}
        {work.map((w, i) => (
          <Fragment key={w.machineCode}>
            {i > 0 && ", "}
            <MachineSetupLink machineCode={w.machineCode} className="font-mono font-medium" />
            {w.steps > 1 && ` (${formatInteger(w.steps)})`}
          </Fragment>
        ))}
        .{" "}
        {canEdit
          ? "Set the speed on the machine, and tick Update spec routes and open jobs there so these steps take it."
          : `${whoCan("machines.edit")} can set the machine's speed.`}
      </span>
    </div>
  );
}
