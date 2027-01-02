import { useAtomValue } from "@effect/atom-react";
import { type BoardSupplierRule, materialOptionLabel } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { LabelledInput, useConfirmed } from "@/components/setup/setup-parts";
import { parseSixteenths, sixteenthsText } from "@/components/specs/spec-format";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import {
  estimatingKey,
  materialsAtom,
  removeBoardSupplierRuleAtom,
  saveBoardSupplierRuleAtom,
  supplierMaterialsAtom,
} from "@/rpc/estimating";
import { suppliersAtom } from "@/rpc/suppliers";

/**
 * Who board of a grade is bought from first (Setup > Board grades > Preferred suppliers), for
 * every sheet or a size range. Only suppliers with a price for the grade can be chosen.
 */
export function BoardSupplierRuleDialog({
  open,
  rule,
  materialId,
  onOpenChange,
}: {
  readonly open: boolean;
  /** Null adds a rule, for `materialId`'s grade when given. */
  readonly rule: BoardSupplierRule | null;
  readonly materialId?: number | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogFor on={open || null} onClose={() => onOpenChange(false)} className="sm:max-w-md">
      {() => <RuleForm rule={rule} materialId={materialId} onDone={() => onOpenChange(false)} />}
    </DialogFor>
  );
}

const SIZES = [
  ["minWidth", "Width from (in)"],
  ["maxWidth", "Width to (in)"],
  ["minLength", "Length from (in)"],
  ["maxLength", "Length to (in)"],
] as const;
const MSFS = [
  ["minMsf", "MSF from"],
  ["maxMsf", "MSF up to"],
] as const;

function RuleForm({
  rule,
  materialId,
  onDone,
}: {
  readonly rule: BoardSupplierRule | null;
  readonly materialId: number | undefined;
  readonly onDone: () => void;
}) {
  const ids = useId();
  const { canCall } = useAccess();
  const save = useSave(saveBoardSupplierRuleAtom, [estimatingKey]);
  const remove = useConfirmed(removeBoardSupplierRuleAtom, [estimatingKey]);
  const initial = {
    grade: String(rule?.materialId ?? materialId ?? ""),
    supplierCode: rule?.supplierCode ?? "",
    minWidth: sixteenthsText(rule?.minWidth16ths ?? 0),
    maxWidth: sixteenthsText(rule?.maxWidth16ths ?? 0),
    minLength: sixteenthsText(rule?.minLength16ths ?? 0),
    maxLength: sixteenthsText(rule?.maxLength16ths ?? 0),
    minMsf: String(rule?.minMsf ?? ""),
    maxMsf: String(rule?.maxMsf ?? ""),
    notes: rule?.notes ?? "",
  };
  const [customerCode, setCustomerCode] = useState<string | null>(rule?.customerCode ?? null);
  const [form, setForm] = useState(initial);
  useDirtyDialog(
    JSON.stringify(form) !== JSON.stringify(initial) ||
      customerCode !== (rule?.customerCode ?? null),
  );
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const materials = AsyncResult.getOrElse(useAtomValue(materialsAtom({})), () => []);
  const grade = Number(form.grade);
  const prices =
    AsyncResult.getOrElse(
      useAtomValue(queryIf(grade > 0, () => supplierMaterialsAtom({ materialId: grade }))),
      () => null,
    ) ?? [];
  const suppliers =
    AsyncResult.getOrElse(
      useAtomValue(queryIf(canCall("pageSuppliers"), () => suppliersAtom)),
      () => null,
    ) ?? [];
  const nameOf = (code: string) => suppliers.find((s) => s.code === code)?.name;
  const sellers = [
    ...new Set([
      ...prices.map((p) => p.supplierCode as string),
      // The rule's own, though it may no longer sell the grade.
      ...(rule && form.grade === initial.grade ? [rule.supplierCode as string] : []),
    ]),
  ];
  const gradeKnown = materials.some((m) => m.id === grade);

  const submit = async () => {
    if (form.grade === "") return save.refuse("Choose the grade");
    if (form.supplierCode === "") return save.refuse("Choose the supplier");
    const sizes = SIZES.map(([key]) => parseSixteenths(form[key]));
    if (sizes.some((s) => s === undefined)) {
      return save.refuse("Type each size in inches, like 22.5 or 22 1/2, or leave it blank");
    }
    const [minWidth16ths, maxWidth16ths, minLength16ths, maxLength16ths] = sizes.map(
      (s) => s || null,
    ) as [number | null, number | null, number | null, number | null];
    const [minMsf, maxMsf] = [form.minMsf, form.maxMsf].map((raw) => {
      const typed = raw.trim().replaceAll(",", "");
      return typed === "" ? null : Number(typed);
    }) as [number | null, number | null];
    if ([minMsf, maxMsf].some((v) => v !== null && !(v > 0))) {
      return save.refuse("Type each MSF as a number, like 5 or 12.5, or leave it blank");
    }
    const saved = await save.run({
      ...(rule ? { id: rule.id } : {}),
      materialId: grade,
      supplierCode: form.supplierCode,
      minWidth16ths,
      maxWidth16ths,
      minLength16ths,
      maxLength16ths,
      minMsf,
      maxMsf,
      customerCode: customerCode as BoardSupplierRule["customerCode"],
      notes: form.notes.trim(),
    });
    if (!saved) return;
    toast.success(`${saved.value.grade} is bought from ${saved.value.supplierName} first`);
    onDone();
  };

  const box = (key: (typeof SIZES | typeof MSFS)[number][0], label: string, reads?: "size") => (
    <LabelledInput
      key={key}
      reads={reads}
      id={`${ids}-${key}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      placeholder="Any"
      value={form[key]}
      onValue={(value) => set({ [key]: value })}
    />
  );

  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      <DialogHead
        title={rule ? `Preferred supplier for ${rule.grade}` : "Add a preferred supplier"}
      >
        Quotes and board orders both start at this supplier. Leave the customer, sizes and MSF blank
        for every order. A rule for a customer goes first, then one with sizes, then one with MSF,
        then the grade's rule for every order. Width and length are the order sheet's and never
        swap.
      </DialogHead>
      <Labelled id={`${ids}-grade`} label="Board grade">
        <Choice
          value={form.grade}
          onChange={(g) => set({ grade: g, supplierCode: "" })}
          options={[
            rule && !gradeKnown && form.grade === initial.grade && [form.grade, rule.grade],
            ...materials.map((m) => [String(m.id), materialOptionLabel(m)] as const),
          ]}
          placeholder="Choose a grade"
          id={`${ids}-grade`}
          className="w-full"
        />
      </Labelled>
      <Labelled id={`${ids}-supplier`} label="Buy from">
        <Choice
          value={form.supplierCode}
          onChange={(supplierCode) => set({ supplierCode })}
          options={sellers.map((code) => [code, nameOf(code) ? `${nameOf(code)} (${code})` : code])}
          placeholder="Choose a supplier"
          disabled={form.grade === ""}
          id={`${ids}-supplier`}
          className="w-full"
        />
        <p className="text-muted-foreground text-xs">
          Suppliers with a price for the grade. Add a supplier price first for any other.
        </p>
      </Labelled>
      <div className="grid grid-cols-2 gap-4">
        {SIZES.map(([key, label]) => box(key, label, "size"))}
      </div>
      <div className="grid grid-cols-2 gap-4">{MSFS.map(([key, label]) => box(key, label))}</div>
      <Labelled id={`${ids}-customer`} label="Only for customer">
        <CustomerPicker
          id={`${ids}-customer`}
          value={customerCode}
          fallbackName={rule?.customerName ?? undefined}
          onChange={setCustomerCode}
          placeholder="Every customer"
          noneLabel="Every customer"
        />
      </Labelled>
      <LabelledInput
        id={`${ids}-notes`}
        label="Notes"
        maxLength={500}
        autoComplete="off"
        value={form.notes}
        onValue={(notes) => set({ notes })}
      />
      <Refusal message={save.error} />
      <DialogFooter>
        {rule && canCall("removeBoardSupplierRule") && (
          <ConfirmButton
            type="button"
            variant="ghost"
            className="text-destructive sm:mr-auto"
            title={`Remove the preferred supplier for ${rule.grade}?`}
            description="Board of this grade is proposed from the item's own supplier again."
            confirmLabel="Remove"
            onConfirm={() =>
              remove({ id: rule.id }, `Preferred supplier for ${rule.grade} removed`, onDone)
            }
          >
            <Trash2Icon />
            Remove
          </ConfirmButton>
        )}
        <Button type="submit" disabled={save.busy}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
