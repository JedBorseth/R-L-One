import { useAtomValue } from "@effect/atom-react";
import { boardGradeName, boardTestOptionLabel, boardTestsFor, wallOfFlute } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useSave } from "@/lib/use-save";
import {
  addStandardMaterialsAtom,
  estimatingKey,
  flutesAtom,
  materialsAtom,
} from "@/rpc/estimating";
import { codeName } from "./dialog-parts";

/**
 * Add the grades RL quotes from (rl-erp's price books: 20 to 62 ECT and 125# to 275# single
 * wall, 42 to 82 ECT and 200# to 400# double wall) in one flute at once, named as OrderlineBOX
 * names them ("ECT 32 C"), each with its ECT or burst test. Grades already set up are shown
 * and left alone.
 */
export function StandardGradesDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogFor on={open || null} onClose={() => onOpenChange(false)} className="sm:max-w-[560px]">
      {() => <StandardGradesBody onDone={() => onOpenChange(false)} />}
    </DialogFor>
  );
}

function StandardGradesBody({ onDone }: { readonly onDone: () => void }) {
  const save = useSave(addStandardMaterialsAtom, [estimatingKey]);
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const existing = AsyncResult.getOrElse(
    useAtomValue(materialsAtom({ includeInactive: true })),
    () => [],
  );
  const [flute, setFlute] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  useSavingDialog(save.busy);

  const names = useMemo(
    () => new Set(existing.map((m) => m.grade.trim().toUpperCase())),
    [existing],
  );
  const tests = flute
    ? boardTestsFor(flute).map((test) => ({
        ...test,
        setUp: names.has(boardGradeName(test, flute).toUpperCase()),
      }))
    : [];
  const wall = wallOfFlute(flute);

  const submit = async () => {
    if (!flute) return save.refuse("Choose the flute.");
    const keys = tests.filter((t) => ticked.has(t.key) && !t.setUp).map((t) => t.key);
    if (keys.length === 0) return save.refuse("Tick the grades to add.");
    const added = await save.run({ fluteCode: flute, keys });
    if (!added) return;
    const n = added.value.length;
    toast.success(n === 1 ? "Added 1 board grade" : `Added ${n} board grades`);
    onDone();
  };

  return (
    <div className="grid gap-5">
      <DialogHead title="Add standard grades">
        The ECT and burst grades RL quotes from, in one flute. Each is named the way RL has always
        named grades and carries its test. Add what each supplier charges afterwards.
      </DialogHead>

      <Labelled tight id="standard-grades-flute" label="Flute">
        <Choice
          value={flute}
          onChange={(f) => {
            setFlute(f);
            setTicked(new Set());
          }}
          options={flutes.map((f) => [f.code, codeName(f)])}
          placeholder="Choose a flute"
          id="standard-grades-flute"
          className="w-full"
        />
      </Labelled>

      {flute && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">
            {wall === "DW" ? "Double wall" : "Single wall"} grades in {flute} flute
          </legend>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            {tests.map((t) => {
              const done = t.setUp;
              const id = `standard-grade-${t.key}`;
              return (
                <div key={t.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={id}
                    checked={done || ticked.has(t.key)}
                    disabled={done}
                    onCheckedChange={(v) =>
                      setTicked((s) => {
                        const next = new Set(s);
                        if (v === true) next.add(t.key);
                        else next.delete(t.key);
                        return next;
                      })
                    }
                  />
                  <label htmlFor={id} className={done ? "text-muted-foreground" : undefined}>
                    {boardTestOptionLabel(t)}
                    {done && " · set up"}
                  </label>
                </div>
              );
            })}
          </div>
          <div className="flex gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTicked(new Set(tests.filter((t) => !t.setUp).map((t) => t.key)))}
            >
              Tick all
            </Button>
          </div>
        </fieldset>
      )}

      <Refusal message={save.error} />

      <DialogButtons onCancel={onDone} save="Add grades" disabled={save.busy} onSave={submit} />
    </div>
  );
}
