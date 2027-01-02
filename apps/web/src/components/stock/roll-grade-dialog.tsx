import type { RollGrade, RollSupplierRule } from "@rl-one/domain";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { FormDialog } from "@/components/customers/record-dialogs";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { changedFields } from "@/lib/changed-fields";
import { useSave } from "@/lib/use-save";
import {
  deleteRollGradeAtom,
  rollStockKeys,
  setRollSupplierRuleAtom,
  upsertRollGradeAtom,
} from "@/rpc/roll-stock";
import { StockForm, useBoxes } from "./stock-form";
import { LabelTick, TightField, TightInput } from "./tight-fields";

/** A number as typed; undefined when blank or unreadable. */
const numberOf = (text: string): number | undefined => {
  const t = text.replace(/,/g, "").trim();
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};

interface WidthRow {
  readonly key: number;
  readonly widthIn: string;
  readonly minRolls: string;
  readonly rollLbs: string;
}

/** What is typed of each width: its heading, and how its box is named after "Width 1". */
const WIDTH_FIGURES = [
  ["widthIn", "Width (in)", "(in)"],
  ["minRolls", "Min on hand (rolls)", "min on hand (rolls)"],
  ["rollLbs", "Full roll (lb)", "full roll (lb)"],
] as const;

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
    <FormDialog open={open} onOpenChange={onOpenChange} className="gap-0 p-0 sm:max-w-2xl">
      {(close) => <RollGradeForm grade={grade} onDone={close} />}
    </FormDialog>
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
  const upsert = useSave(upsertRollGradeAtom, rollStockKeys);
  const remove = useSave(deleteRollGradeAtom, rollStockKeys);
  const busy = upsert.busy || remove.busy;
  useSavingDialog(busy);
  const { values, put, box, pick } = useBoxes({
    code: grade?.code ?? "",
    description: grade?.description ?? "",
    lbPerMsf: grade ? String(grade.lbPerMsf) : "",
    caliperPt: grade?.caliperPt == null ? "" : String(grade.caliperPt),
    directional: grade?.directional ?? false,
    supplierCode: grade?.supplierCode ?? "",
    active: grade?.active ?? true,
  });
  const [opened] = useState(values);
  const [widths, setWidths] = useState<Array<WidthRow>>(
    (grade?.widths ?? []).map((w) => ({
      key: nextKey++,
      widthIn: String(w.widthIn),
      minRolls: String(w.minRolls),
      rollLbs: String(w.rollLbs),
    })),
  );
  const [openedWidths] = useState(widths);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useDirtyDialog(
    values.code !== opened.code ||
      values.directional !== opened.directional ||
      values.supplierCode !== opened.supplierCode ||
      values.active !== opened.active ||
      widths !== openedWidths,
  );

  const save = async () => {
    remove.refuse(null);
    const code = values.code.trim();
    const lbPerMsf = numberOf(values.lbPerMsf);
    if (code === "") return upsert.refuse("Enter the grade's code");
    if (lbPerMsf === undefined || lbPerMsf <= 0) {
      return upsert.refuse("Enter the basis weight in pounds per 1,000 sq ft");
    }
    const caliper = numberOf(values.caliperPt);
    if (values.caliperPt.trim() !== "" && (caliper === undefined || caliper <= 0)) {
      return upsert.refuse("Enter the caliper in points, or leave it blank");
    }
    const parsed = [];
    for (const w of widths) {
      const widthIn = numberOf(w.widthIn);
      const minRolls = numberOf(w.minRolls) ?? 0;
      const rollLbs = numberOf(w.rollLbs);
      if (widthIn === undefined || widthIn <= 0) return upsert.refuse("Enter each width in inches");
      if (!Number.isInteger(minRolls) || minRolls < 0) {
        return upsert.refuse(`Minimum on hand for ${widthIn}" is a whole number of rolls`);
      }
      if (rollLbs === undefined || rollLbs <= 0) {
        return upsert.refuse(`Enter what a full ${widthIn}" roll weighs, in pounds`);
      }
      parsed.push({ widthIn, minRolls, rollLbs });
    }
    const fields = {
      code,
      description: values.description.trim(),
      lbPerMsf,
      caliperPt: caliper ?? null,
      directional: values.directional,
      supplierCode: values.supplierCode || null,
      active: values.active,
      widths: parsed,
    };
    const saved = await upsert.run(
      grade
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
    );
    if (!saved) return;
    toast.success(`Roll grade ${code} ${grade ? "saved" : "added"}`);
    onDone();
  };

  const removeGrade = async ({ id, code }: RollGrade) => {
    if (!confirmRemove) return setConfirmRemove(true);
    if (!(await remove.run({ id }))) return;
    toast.success(`Roll grade ${code} removed`);
    onDone();
  };

  return (
    <StockForm
      noValidate
      title={grade ? `Roll grade ${grade.code}` : "New roll grade"}
      hint="The basis weight turns a roll's weight into square feet and linear feet everywhere in RL One. Changing it changes every roll of the grade."
      error={remove.error ?? upsert.error}
      onSave={save}
      onCancel={onDone}
      save={grade ? "Save" : "Add grade"}
      disabled={busy}
      before={
        grade && (
          <Button
            variant={confirmRemove ? "destructive" : "ghost"}
            className="mr-auto"
            disabled={busy}
            onClick={() => void removeGrade(grade)}
          >
            {confirmRemove ? "Click again to remove" : "Remove grade"}
          </Button>
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <TightInput
          label="Code"
          hint="As items name the grade, so jobs on it count."
          autoFocus={grade === null}
          {...box("code")}
        />
        <TightInput label="Description" {...box("description")} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TightInput
          label="Basis weight (lb per 1,000 sq ft)"
          hint="From the mill's spec sheet."
          inputMode="decimal"
          {...box("lbPerMsf")}
        />
        <TightInput
          label="Caliper (pt)"
          hint="Thousandths of an inch; optional."
          inputMode="decimal"
          {...box("caliperPt")}
        />
        <TightField label="Supplier">
          {(id) => <SupplierSelect id={id} {...pick("supplierCode")} anyLabel="No supplier yet" />}
        </TightField>
      </div>
      <div className="flex flex-wrap gap-6">
        <LabelTick
          label="Directional: sheets follow the grain, never turned on the roll"
          checked={values.directional}
          onChange={(directional) => put({ directional })}
        />
        <LabelTick label="Active" checked={values.active} onChange={(active) => put({ active })} />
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
                {WIDTH_FIGURES.map(([field, heading]) => (
                  <th key={field} className="pb-1 text-left font-medium">
                    {heading}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {widths.map((w, i) => (
                <tr key={w.key}>
                  {WIDTH_FIGURES.map(([field, , named]) => (
                    <td key={field} className="py-1 pr-2">
                      <Input
                        aria-label={`Width ${i + 1} ${named}`}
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
    </StockForm>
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
    <FormDialog open={open} onOpenChange={onOpenChange} className="gap-0 p-0 sm:max-w-lg">
      {(close) => <RuleForm rule={rule} onDone={close} />}
    </FormDialog>
  );
}

function RuleForm({
  rule,
  onDone,
}: {
  readonly rule: RollSupplierRule | null;
  readonly onDone: () => void;
}) {
  const set = useSave(setRollSupplierRuleAtom, rollStockKeys);
  useSavingDialog(set.busy);
  const { values, box, pick } = useBoxes({
    supplierCode: rule?.supplierCode ?? "",
    minRolls: String(rule?.minRolls ?? 22),
    maxRolls: rule?.maxRolls == null ? "" : String(rule.maxRolls),
    maxLbs: rule?.maxLbs == null ? "" : String(rule.maxLbs),
  });

  const save = async () => {
    const { supplierCode } = values;
    if (supplierCode === "") return set.refuse("Choose the supplier");
    const minRolls = numberOf(values.minRolls);
    const maxRolls = numberOf(values.maxRolls);
    const maxLbs = numberOf(values.maxLbs);
    if (minRolls === undefined || !Number.isInteger(minRolls) || minRolls <= 0) {
      return set.refuse("A full truck is a whole number of rolls");
    }
    if (
      values.maxRolls.trim() !== "" &&
      (maxRolls === undefined || !Number.isInteger(maxRolls) || maxRolls < minRolls)
    ) {
      return set.refuse("The most rolls is a whole number, at least a full truck");
    }
    if (values.maxLbs.trim() !== "" && (maxLbs === undefined || maxLbs <= 0)) {
      return set.refuse("Enter the truck's weight limit in pounds, or leave it blank");
    }
    const saved = await set.run({
      supplierCode,
      minRolls,
      maxRolls: maxRolls ?? null,
      maxLbs: maxLbs ?? null,
    });
    if (!saved) return;
    toast.success(`Truck rules for ${saved.value.supplierName} saved`);
    onDone();
  };

  return (
    <StockForm
      noValidate
      title={rule ? `Roll truck: ${rule.supplierName}` : "Roll truck rules for a supplier"}
      hint="Roll stock to order tops each truck up to a full truck, within its limits."
      className="grid gap-4 px-6 py-5"
      error={set.error}
      onSave={save}
      onCancel={onDone}
      save="Save"
      disabled={set.busy}
    >
      {!rule && (
        <TightField label="Supplier">
          {(id) => <SupplierSelect id={id} {...pick("supplierCode")} />}
        </TightField>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <TightInput
          label="Full truck (rolls)"
          hint="The minimum order."
          inputMode="numeric"
          {...box("minRolls")}
        />
        <TightInput
          label="Most rolls"
          hint="Blank: no limit."
          inputMode="numeric"
          {...box("maxRolls")}
        />
        <TightInput
          label="Weight limit (lb)"
          hint="Blank: no limit."
          inputMode="numeric"
          {...box("maxLbs")}
        />
      </div>
    </StockForm>
  );
}
