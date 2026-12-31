import type { ConversionStep } from "@rl-one/domain";
import { MachineCodeField } from "./types/machine-code-field";

/** A step to pick a machine for, with every label it goes by: steps on one rate share one. */
export interface StepToPick {
  readonly step: string;
  readonly labels: ReadonlyArray<string>;
  readonly remembered: boolean;
  /** The machine its rate names, when RL One does not have it. */
  readonly unknown: string | null;
}

export const stepsWithoutMachine = (
  steps: ReadonlyArray<ConversionStep>,
): ReadonlyArray<StepToPick> => {
  const byStep = new Map<string, StepToPick>();
  for (const st of steps) {
    if (st.problem === null) continue;
    const labels = [...(byStep.get(st.step)?.labels ?? []), st.label];
    byStep.set(st.step, {
      step: st.step,
      labels: [...new Set(labels)],
      remembered: st.remembered,
      unknown: st.machineCode,
    });
  }
  return [...byStep.values()];
};

/** Quoted steps whose rate names no machine: pick one for each, and it goes on the route. */
export function StepMachines({
  steps,
  picked,
  onPick,
}: {
  readonly steps: ReadonlyArray<StepToPick>;
  readonly picked: Readonly<Record<string, string | null>>;
  readonly onPick: (step: string, machineCode: string | null) => void;
}) {
  const left = steps.filter((st) => !picked[st.step]).length;
  return (
    <fieldset className="grid gap-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Machines to pick</legend>
      <p className="text-muted-foreground text-sm">
        {steps.length === 1 ? "This step's rate names" : "These steps' rates name"} no machine yet.
        Pick where {steps.length === 1 ? "it runs" : "each runs"}, and it goes on the route.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {steps.map((st) => (
          <MachineCodeField
            key={st.step}
            label={st.labels.join(", ")}
            value={picked[st.step] ?? null}
            onChange={(code) => onPick(st.step, code)}
            hint={
              st.unknown !== null && !picked[st.step]
                ? `Its rate names ${st.unknown}, which is not an active machine.`
                : st.remembered
                  ? "Kept on the rate, so the next quote won't ask."
                  : "For this job only."
            }
          />
        ))}
      </div>
      {left > 0 && (
        <p className="text-warning-ink text-xs">
          {left === 1 ? "A step" : "Steps"} left without a machine {left === 1 ? "stays" : "stay"}{" "}
          off the route: planning won't see {left === 1 ? "it" : "them"}, and the job sheet says so.
          You can add {left === 1 ? "it" : "them"} later on the item.
        </p>
      )}
    </fieldset>
  );
}

/** Steps whose rate names a machine: where each goes, to change for this item only. */
export function RateMachines({
  steps,
  picked,
  onPick,
}: {
  readonly steps: ReadonlyArray<ConversionStep>;
  readonly picked: Readonly<Record<string, string | null>>;
  readonly onPick: (step: string, machineCode: string | null) => void;
}) {
  return (
    <fieldset className="grid gap-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Machines</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {[...new Map(steps.map((st) => [st.step, st])).values()].map((st) => (
          <MachineCodeField
            key={st.step}
            label={steps
              .filter((s) => s.step === st.step)
              .map((s) => s.label)
              .join(", ")}
            value={picked[st.step] ?? st.machineCode}
            onChange={(code) => onPick(st.step, code)}
            rates={false}
            hint={
              (picked[st.step] ?? st.machineCode) === st.machineCode
                ? "The machine on its rate."
                : `For this item only: its rate stays on ${st.machineCode}.`
            }
          />
        ))}
      </div>
    </fieldset>
  );
}
