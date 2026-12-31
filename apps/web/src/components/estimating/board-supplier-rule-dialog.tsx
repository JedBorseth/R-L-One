import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type BoardSupplierRule, materialOptionLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { parseSixteenths, sixteenthsText } from "@/components/specs/spec-format";
import { FormAlert } from "@/components/stock/form-alert";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <RuleForm rule={rule} materialId={materialId} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

const SIZES = [
  ["minWidth", "Width from (in)"],
  ["maxWidth", "Width to (in)"],
  ["minLength", "Length from (in)"],
  ["maxLength", "Length to (in)"],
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
  const save = useAtomSet(saveBoardSupplierRuleAtom, { mode: "promiseExit" });
  const remove = useAtomSet(removeBoardSupplierRuleAtom, { mode: "promiseExit" });
  const initial = {
    grade: String(rule?.materialId ?? materialId ?? ""),
    supplierCode: rule?.supplierCode ?? "",
    minWidth: sixteenthsText(rule?.minWidth16ths ?? 0),
    maxWidth: sixteenthsText(rule?.maxWidth16ths ?? 0),
    minLength: sixteenthsText(rule?.minLength16ths ?? 0),
    maxLength: sixteenthsText(rule?.maxLength16ths ?? 0),
    minMsf: rule?.minMsf == null ? "" : String(rule.minMsf),
    maxMsf: rule?.maxMsf == null ? "" : String(rule.maxMsf),
    notes: rule?.notes ?? "",
  };
  const [customerCode, setCustomerCode] = useState<string | null>(rule?.customerCode ?? null);
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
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
    if (form.grade === "") return setError("Choose the grade");
    if (form.supplierCode === "") return setError("Choose the supplier");
    const sizes = SIZES.map(([key]) => parseSixteenths(form[key]));
    if (sizes.some((s) => s === undefined)) {
      return setError("Type each size in inches, like 22.5 or 22 1/2, or leave it blank");
    }
    const [minWidth16ths, maxWidth16ths, minLength16ths, maxLength16ths] = sizes.map(
      (s) => s || null,
    ) as [number | null, number | null, number | null, number | null];
    const [minMsf, maxMsf] = [form.minMsf, form.maxMsf].map((raw) => {
      const typed = raw.trim().replaceAll(",", "");
      return typed === "" ? null : Number(typed);
    }) as [number | null, number | null];
    if ([minMsf, maxMsf].some((v) => v !== null && !(v > 0))) {
      return setError("Type each MSF as a number, like 5 or 12.5, or leave it blank");
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: {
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
      },
      reactivityKeys: [estimatingKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${exit.value.grade} is bought from ${exit.value.supplierName} first`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {rule ? `Preferred supplier for ${rule.grade}` : "Add a preferred supplier"}
        </DialogTitle>
        <DialogDescription>
          Quotes and board orders both start at this supplier. Leave the customer, sizes and MSF
          blank for every order. A rule for a customer goes first, then one with sizes, then one
          with MSF, then the grade's rule for every order. Width and length are the order sheet's
          and never swap.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-grade`}>Board grade</Label>
        <Select value={form.grade} onValueChange={(g) => set({ grade: g, supplierCode: "" })}>
          <SelectTrigger id={`${ids}-grade`} className="w-full">
            <SelectValue placeholder="Choose a grade" />
          </SelectTrigger>
          <SelectContent>
            {rule && !gradeKnown && form.grade === initial.grade && (
              <SelectItem value={form.grade}>{rule.grade}</SelectItem>
            )}
            {materials.map((m) => (
              <SelectItem key={m.id} value={String(m.id)}>
                {materialOptionLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-supplier`}>Buy from</Label>
        <Select
          value={form.supplierCode}
          onValueChange={(supplierCode) => set({ supplierCode })}
          disabled={form.grade === ""}
        >
          <SelectTrigger id={`${ids}-supplier`} className="w-full">
            <SelectValue placeholder="Choose a supplier" />
          </SelectTrigger>
          <SelectContent>
            {sellers.map((code) => (
              <SelectItem key={code} value={code}>
                {nameOf(code) ? `${nameOf(code)} (${code})` : code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">
          Suppliers with a price for the grade. Add a supplier price first for any other.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {SIZES.map(([key, label]) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={`${ids}-${key}`}>{label}</Label>
            <Input
              reads="size"
              id={`${ids}-${key}`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Any"
              value={form[key]}
              onChange={(e) => set({ [key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4">
        {(
          [
            ["minMsf", "MSF from"],
            ["maxMsf", "MSF up to"],
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={`${ids}-${key}`}>{label}</Label>
            <Input
              id={`${ids}-${key}`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Any"
              value={form[key]}
              onChange={(e) => set({ [key]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-customer`}>Only for customer</Label>
        <CustomerPicker
          id={`${ids}-customer`}
          value={customerCode}
          fallbackName={rule?.customerName ?? undefined}
          onChange={setCustomerCode}
          placeholder="Every customer"
          noneLabel="Every customer"
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${ids}-notes`}>Notes</Label>
        <Input
          id={`${ids}-notes`}
          maxLength={500}
          autoComplete="off"
          value={form.notes}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </div>
      <FormAlert message={error} />
      <DialogFooter>
        {rule && canCall("removeBoardSupplierRule") && (
          <ConfirmButton
            type="button"
            variant="ghost"
            className="text-destructive sm:mr-auto"
            title={`Remove the preferred supplier for ${rule.grade}?`}
            description="Board of this grade is proposed from the item's own supplier again."
            confirmLabel="Remove"
            onConfirm={async () => {
              const exit = await remove({
                payload: { id: rule.id },
                reactivityKeys: [estimatingKey],
              });
              if (Exit.isSuccess(exit)) {
                toast.success(`Preferred supplier for ${rule.grade} removed`);
                onDone();
              }
              return exit;
            }}
          >
            <Trash2Icon />
            Remove
          </ConfirmButton>
        )}
        <Button type="submit" disabled={pending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
