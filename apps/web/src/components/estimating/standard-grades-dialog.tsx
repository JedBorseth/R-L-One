import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { boardGradeName, boardTestOptionLabel, boardTestsFor, wallOfFlute } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import {
  addStandardMaterialsAtom,
  estimatingKey,
  flutesAtom,
  materialsAtom,
} from "@/rpc/estimating";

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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {open && <StandardGradesBody onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function StandardGradesBody({ onDone }: { readonly onDone: () => void }) {
  const add = useAtomSet(addStandardMaterialsAtom, { mode: "promiseExit" });
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const existing = AsyncResult.getOrElse(
    useAtomValue(materialsAtom({ includeInactive: true })),
    () => [],
  );
  const [flute, setFlute] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useSavingDialog(busy);
  const [error, setError] = useState<string | null>(null);

  const names = useMemo(
    () => new Set(existing.map((m) => m.grade.trim().toUpperCase())),
    [existing],
  );
  const tests = flute ? boardTestsFor(flute) : [];
  const isSetUp = (key: string) => {
    const test = tests.find((t) => t.key === key);
    return test ? names.has(boardGradeName(test, flute).toUpperCase()) : false;
  };
  const wall = wallOfFlute(flute);

  const submit = async () => {
    setError(null);
    const keys = tests.filter((t) => ticked.has(t.key) && !isSetUp(t.key)).map((t) => t.key);
    if (!flute) return setError("Choose the flute.");
    if (keys.length === 0) return setError("Tick the grades to add.");
    setBusy(true);
    const exit = await add({
      payload: { fluteCode: flute, keys },
      reactivityKeys: [estimatingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      const n = exit.value.length;
      toast.success(n === 1 ? "Added 1 board grade" : `Added ${n} board grades`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Add standard grades</DialogTitle>
        <DialogDescription>
          The ECT and burst grades RL quotes from, in one flute. Each is named the way RL has always
          named grades and carries its test. Add what each supplier charges afterwards.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-1.5">
        <Label htmlFor="standard-grades-flute">Flute</Label>
        <Select
          value={flute}
          onValueChange={(f) => {
            setFlute(f);
            setTicked(new Set());
          }}
        >
          <SelectTrigger id="standard-grades-flute" className="w-full">
            <SelectValue placeholder="Choose a flute" />
          </SelectTrigger>
          <SelectContent>
            {flutes.map((f) => (
              <SelectItem key={f.code} value={f.code}>
                {f.description ? `${f.code} · ${f.description}` : f.code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {flute && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">
            {wall === "DW" ? "Double wall" : "Single wall"} grades in {flute} flute
          </legend>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            {tests.map((t) => {
              const done = isSetUp(t.key);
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
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setTicked(new Set(tests.filter((t) => !isSetUp(t.key)).map((t) => t.key)))
              }
            >
              Tick all
            </Button>
          </div>
        </fieldset>
      )}

      <Refusal message={error} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={busy}>
          Add grades
        </Button>
      </DialogFooter>
    </div>
  );
}
