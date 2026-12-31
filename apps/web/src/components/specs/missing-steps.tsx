import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type AddMissingRouteStepsInput, itemNumber } from "@rl-one/domain";
import { unroutedText } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { RateMachines, StepMachines, stepsWithoutMachine } from "@/components/quotes/step-machines";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addMissingRouteStepsAtom, missingRouteStepsQuery } from "@/rpc/missing-steps";
import { productionKey } from "@/rpc/production";
import { specsKey } from "@/rpc/specs";

interface MissingStepsProps {
  readonly specNo: string;
  readonly versionNo: number;
  /** The notes of the item or the job the page shows. */
  readonly notes: string;
  /** The job the page shows, if it shows one. */
  readonly woNo?: number;
}

/**
 * Steps the quote had that are not on the route, because no machine was set for them when it was
 * converted: one click puts them on the item and on its jobs nobody has started. Nothing when
 * the notes do not name any.
 */
export function MissingSteps(props: MissingStepsProps) {
  const text = unroutedText(props.notes);
  const canAdd = useAccess().canCall("addMissingRouteSteps");
  if (text === null) return null;
  return (
    <section
      aria-label="Steps not on the route"
      className="bg-warning-soft text-warning-ink grid gap-3 rounded-md px-4 py-3 text-sm"
    >
      <p>
        <span className="font-medium">Quoted, but not on the route:</span> {text}. No machine was
        set for this work when the quote was converted, so planning can't see it and the job sheet
        prints it as a note.
      </p>
      {canAdd ? (
        <AddSteps {...props} />
      ) : (
        <p>Someone who edits items can add it on the item's page.</p>
      )}
    </section>
  );
}

function AddSteps({ specNo, versionNo, woNo }: MissingStepsProps) {
  const result = useAtomValue(missingRouteStepsQuery(specNo, versionNo));
  const add = useAtomSet(addMissingRouteStepsAtom, { mode: "promiseExit" });
  const [picked, setPicked] = useState<Readonly<Record<string, string | null>>>({});
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  if (AsyncResult.isFailure(result)) return <p>Couldn't work the steps out. Reload the page.</p>;
  if (!AsyncResult.isSuccess(result)) return null;
  const { steps, byHand, jobs } = result.value;
  const toPick = stepsWithoutMachine(steps);
  const onRates = steps.filter((st) => st.problem === null);
  const ready = steps.some((st) => st.problem === null || picked[st.step]);
  const here = jobs.find((j) => j.woNo === woNo);
  const next = jobs.filter((j) => j.leftAlone === null);
  const left = jobs.filter((j) => j.leftAlone !== null);

  // A job that has started keeps its route and its note.
  if (here?.leftAlone) return <p>{here.leftAlone}</p>;

  const run = async (noteOnly: boolean) => {
    const payload: AddMissingRouteStepsInput = {
      specNo,
      versionNo,
      ...(noteOnly
        ? { noteOnly }
        : {
            machines: Object.entries(picked).flatMap(([step, machineCode]) =>
              machineCode ? [{ step, machineCode }] : [],
            ),
          }),
    };
    setRefusal(null);
    setPending(true);
    const exit = await add({ payload, reactivityKeys: [specsKey, productionKey] });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        noteOnly
          ? "The note is off the item and its jobs"
          : `Steps added to item ${itemNumber(specNo, versionNo)}${
              next.length > 0 ? ` and job ${next.map((j) => j.woNo).join(", ")}` : ""
            }`,
      );
    } else setRefusal(describeExit(exit) ?? "Couldn't change the route");
  };

  return (
    <div className="grid gap-3">
      {toPick.length > 0 && (
        <div className="bg-background text-foreground rounded-md">
          <StepMachines
            steps={toPick}
            picked={picked}
            onPick={(step, code) => setPicked((now) => ({ ...now, [step]: code }))}
          />
        </div>
      )}
      {onRates.length > 0 && (
        <div className="bg-background text-foreground rounded-md">
          <RateMachines
            steps={onRates}
            picked={picked}
            onPick={(step, code) => setPicked((now) => ({ ...now, [step]: code }))}
          />
        </div>
      )}
      {next.length > 0 && (
        <p>
          Goes on item {itemNumber(specNo, versionNo)} and on job{" "}
          {next.map((j) => j.woNo).join(", ")}, not started yet. Print the job sheet again
          afterwards.
        </p>
      )}
      {left.length > 0 && (
        <p>
          Job {left.map((j) => j.woNo).join(", ")} {left.length === 1 ? "has" : "have"} started or
          closed, and {left.length === 1 ? "stays" : "stay"} as{" "}
          {left.length === 1 ? "it is" : "they are"}.
        </p>
      )}
      {byHand.length > 0 && (
        <p>
          Not in the item's costing any more, so to add by hand if still needed: {byHand.join(", ")}
          .
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {steps.length > 0 && (
          <Button size="sm" disabled={pending || !ready} onClick={() => void run(false)}>
            Add to the route
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(true)}>
          Already there or not needed: remove the note
        </Button>
      </div>
      {refusal !== null && (
        <p role="alert" className="text-destructive">
          {refusal}
        </p>
      )}
    </div>
  );
}
