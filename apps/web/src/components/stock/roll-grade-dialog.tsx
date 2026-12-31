import { useAtomSet } from "@effect/atom-react";
import type { RollGrade, RollSupplierRule } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import {
  deleteRollGradeAtom,
  rollStockKeys,
  setRollSupplierRuleAtom,
  upsertRollGradeAtom,
} from "@/rpc/roll-stock";

/** A number as typed; undefined when blank or unreadable. */
const numberOf = (text: string): number | undefined => {
  const t = text.replace(/,/g, "").trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};

function ErrorNote({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

function Field({
  label,
  hint,
  children,
  id,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly id: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

interface WidthRow {
  key: number;
  widthIn: string;
  minRolls: string;
  rollLbs: string;
}

/** Add a roll grade (`grade` null) or change one, with the widths stocked. */
export function RollGradeDialog({
  open,
  grade,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly grade: RollGrade | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl">
        {open && <RollGradeForm grade={grade} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

let nextKey = 1;

function RollGradeForm({
  grade,
  onDone,
}: {
  readonly grade: RollGrade | null;
  readonly onDone: () => void;
}) {
  const id = useId();
  const upsert = useAtomSet(upsertRollGradeAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteRollGradeAtom, { mode: "promiseExit" });
  const [code, setCode] = useState(grade?.code ?? "");
  const [description, setDescription] = useState(grade?.description ?? "");
  const [lbPerMsf, setLbPerMsf] = useState(grade ? String(grade.lbPerMsf) : "");
  const [caliperPt, setCaliperPt] = useState(
    grade?.caliperPt == null ? "" : String(grade.caliperPt),
  );
  const [directional, setDirectional] = useState(grade?.directional ?? false);
  const [supplierCode, setSupplierCode] = useState(grade?.supplierCode ?? "");
  const [active, setActive] = useState(grade?.active ?? true);
  const [widths, setWidths] = useState<Array<WidthRow>>(
    (grade?.widths ?? []).map((w) => ({
      key: nextKey++,
      widthIn: String(w.widthIn),
      minRolls: String(w.minRolls),
      rollLbs: String(w.rollLbs),
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [openedWidths] = useState(widths);
  useDirtyDialog(
    code !== (grade?.code ?? "") ||
      directional !== (grade?.directional ?? false) ||
      supplierCode !== (grade?.supplierCode ?? "") ||
      active !== (grade?.active ?? true) ||
      widths !== openedWidths,
  );

  const save = async () => {
    setError(null);
    const basis = numberOf(lbPerMsf);
    if (code.trim() === "") return setError("Enter the grade's code");
    if (basis === undefined || basis <= 0) {
      return setError("Enter the basis weight in pounds per 1,000 sq ft");
    }
    const caliper = numberOf(caliperPt);
    if (caliperPt.trim() !== "" && (caliper === undefined || caliper <= 0)) {
      return setError("Enter the caliper in points, or leave it blank");
    }
    const parsed = [];
    for (const w of widths) {
      const widthIn = numberOf(w.widthIn);
      const minRolls = numberOf(w.minRolls) ?? 0;
      const rollLbs = numberOf(w.rollLbs);
      if (widthIn === undefined || widthIn <= 0) return setError("Enter each width in inches");
      if (!Number.isInteger(minRolls) || minRolls < 0) {
        return setError(`Minimum on hand for ${widthIn}" is a whole number of rolls`);
      }
      if (rollLbs === undefined || rollLbs <= 0) {
        return setError(`Enter what a full ${widthIn}" roll weighs, in pounds`);
      }
      parsed.push({ widthIn, minRolls, rollLbs });
    }
    setBusy(true);
    const fields = {
      code: code.trim(),
      description: description.trim(),
      lbPerMsf: basis,
      caliperPt: caliper ?? null,
      directional,
      supplierCode: supplierCode === "" ? null : supplierCode,
      active,
      widths: parsed,
    };
    const exit = await upsert({
      payload: grade
        ? {
            id: grade.id,
            ...changedFields(fields, {
              ...grade,
              widths: grade.widths.map(({ widthIn, minRolls, rollLbs }) => ({
                widthIn,
                minRolls,
                rollLbs,
              })),
            }),
          }
        : fields,
      reactivityKeys: rollStockKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(grade ? `Roll grade ${code.trim()} saved` : `Roll grade ${code.trim()} added`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  const removeGrade = async () => {
    if (!grade) return;
    if (!confirmRemove) return setConfirmRemove(true);
    setBusy(true);
    const exit = await remove({ payload: { id: grade.id }, reactivityKeys: rollStockKeys });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Roll grade ${grade.code} removed`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{grade ? `Roll grade ${grade.code}` : "New roll grade"}</DialogTitle>
        <DialogDescription>
          The basis weight turns a roll's weight into square feet and linear feet everywhere in RL
          One. Changing it changes every roll of the grade.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field
            id={`${id}-code`}
            label="Code"
            hint="As items name the grade, so jobs on it count."
          >
            <Input
              id={`${id}-code`}
              value={code}
              autoComplete="off"
              autoFocus={grade === null}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Field id={`${id}-description`} label="Description">
            <Input
              id={`${id}-description`}
              value={description}
              autoComplete="off"
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            id={`${id}-basis`}
            label="Basis weight (lb per 1,000 sq ft)"
            hint="From the mill's spec sheet."
          >
            <Input
              id={`${id}-basis`}
              value={lbPerMsf}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setLbPerMsf(e.target.value)}
            />
          </Field>
          <Field id={`${id}-caliper`} label="Caliper (pt)" hint="Thousandths of an inch; optional.">
            <Input
              id={`${id}-caliper`}
              value={caliperPt}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setCaliperPt(e.target.value)}
            />
          </Field>
          <Field id={`${id}-supplier`} label="Supplier">
            <SupplierSelect
              id={`${id}-supplier`}
              value={supplierCode}
              onChange={setSupplierCode}
              anyLabel="No supplier yet"
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-6">
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={directional} onCheckedChange={(v) => setDirectional(v === true)} />
            Directional: sheets follow the grain, never turned on the roll
          </Label>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={active} onCheckedChange={(v) => setActive(v === true)} />
            Active
          </Label>
        </div>

        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-medium">Widths stocked</h3>
              <p className="text-muted-foreground text-xs">
                The least to keep on hand in rolls, and what a full roll of the width usually weighs
                (turns rolls into pounds when ordering a truck).
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setWidths((ws) => [
                  ...ws,
                  { key: nextKey++, widthIn: "", minRolls: "0", rollLbs: "" },
                ])
              }
            >
              <PlusIcon />
              Add width
            </Button>
          </div>
          {widths.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No widths yet: add each width you buy, e.g. 36", 42" and 48".
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-muted-foreground text-xs">
                <tr>
                  <th className="pb-1 text-left font-medium">Width (in)</th>
                  <th className="pb-1 text-left font-medium">Min on hand (rolls)</th>
                  <th className="pb-1 text-left font-medium">Full roll (lb)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {widths.map((w, i) => (
                  <tr key={w.key}>
                    {(["widthIn", "minRolls", "rollLbs"] as const).map((field) => (
                      <td key={field} className="py-1 pr-2">
                        <Input
                          aria-label={
                            field === "widthIn"
                              ? `Width ${i + 1} (in)`
                              : field === "minRolls"
                                ? `Width ${i + 1} min on hand (rolls)`
                                : `Width ${i + 1} full roll (lb)`
                          }
                          value={w[field]}
                          reads={field === "widthIn" ? "size" : "number"}
                          inputMode="decimal"
                          autoComplete="off"
                          onChange={(e) =>
                            setWidths((ws) =>
                              ws.map((x) =>
                                x.key === w.key ? { ...x, [field]: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </td>
                    ))}
                    <td className="py-1 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove width ${i + 1}`}
                        onClick={() => setWidths((ws) => ws.filter((x) => x.key !== w.key))}
                      >
                        <Trash2Icon />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <ErrorNote message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        {grade && (
          <Button
            type="button"
            variant={confirmRemove ? "destructive" : "ghost"}
            className="mr-auto"
            disabled={busy}
            onClick={() => void removeGrade()}
          >
            {confirmRemove ? "Click again to remove" : "Remove grade"}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {grade ? "Save" : "Add grade"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A roll supplier's truck: a full truck in rolls, and its maximum rolls and pounds. */
export function RollSupplierRuleDialog({
  open,
  rule,
  onOpenChange,
}: {
  readonly open: boolean;
  /** Null: choose the supplier. */
  readonly rule: RollSupplierRule | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        {open && <RuleForm rule={rule} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RuleForm({
  rule,
  onDone,
}: {
  readonly rule: RollSupplierRule | null;
  readonly onDone: () => void;
}) {
  const id = useId();
  const set = useAtomSet(setRollSupplierRuleAtom, { mode: "promiseExit" });
  const [supplierCode, setSupplierCode] = useState(rule?.supplierCode ?? "");
  const [minRolls, setMinRolls] = useState(String(rule?.minRolls ?? 22));
  const [maxRolls, setMaxRolls] = useState(rule?.maxRolls == null ? "" : String(rule.maxRolls));
  const [maxLbs, setMaxLbs] = useState(rule?.maxLbs == null ? "" : String(rule.maxLbs));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setError(null);
    if (supplierCode === "") return setError("Choose the supplier");
    const min = numberOf(minRolls);
    const max = numberOf(maxRolls);
    const lbs = numberOf(maxLbs);
    if (min === undefined || !Number.isInteger(min) || min <= 0) {
      return setError("A full truck is a whole number of rolls");
    }
    if (maxRolls.trim() !== "" && (max === undefined || !Number.isInteger(max) || max < min)) {
      return setError("The most rolls is a whole number, at least a full truck");
    }
    if (maxLbs.trim() !== "" && (lbs === undefined || lbs <= 0)) {
      return setError("Enter the truck's weight limit in pounds, or leave it blank");
    }
    setBusy(true);
    const exit = await set({
      payload: {
        supplierCode,
        minRolls: min,
        maxRolls: maxRolls.trim() === "" ? null : (max ?? null),
        maxLbs: maxLbs.trim() === "" ? null : (lbs ?? null),
      },
      reactivityKeys: rollStockKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Truck rules for ${exit.value.supplierName} saved`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>
          {rule ? `Roll truck: ${rule.supplierName}` : "Roll truck rules for a supplier"}
        </DialogTitle>
        <DialogDescription>
          Roll stock to order tops each truck up to a full truck, within its limits.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 px-6 py-5">
        {!rule && (
          <Field id={`${id}-supplier`} label="Supplier">
            <SupplierSelect id={`${id}-supplier`} value={supplierCode} onChange={setSupplierCode} />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id={`${id}-min`} label="Full truck (rolls)" hint="The minimum order.">
            <Input
              id={`${id}-min`}
              value={minRolls}
              inputMode="numeric"
              autoComplete="off"
              onChange={(e) => setMinRolls(e.target.value)}
            />
          </Field>
          <Field id={`${id}-max`} label="Most rolls" hint="Blank: no limit.">
            <Input
              id={`${id}-max`}
              value={maxRolls}
              inputMode="numeric"
              autoComplete="off"
              onChange={(e) => setMaxRolls(e.target.value)}
            />
          </Field>
          <Field id={`${id}-lbs`} label="Weight limit (lb)" hint="Blank: no limit.">
            <Input
              id={`${id}-lbs`}
              value={maxLbs}
              inputMode="numeric"
              autoComplete="off"
              onChange={(e) => setMaxLbs(e.target.value)}
            />
          </Field>
        </div>
        <ErrorNote message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
