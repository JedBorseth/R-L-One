import { useAtomValue } from "@effect/atom-react";
import type { SheetSizeSetup, Supplier, SupplierSheetLimit } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { DialogFor } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Page } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  AddButton,
  column,
  EditButton,
  figures,
  LabelledInput,
  lastColumn,
  SmallForm,
  supplierColumn,
  useConfirmed,
  useRowDialog,
} from "@/components/setup/setup-parts";
import { formatSixteenths, parseSixteenths, sixteenthsText } from "@/components/specs/spec-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatDate, text } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import {
  removeSupplierSheetLimitMutation,
  saveSheetSizeSettingsMutation,
  saveSupplierSheetLimitMutation,
  sheetSizeSetupAtom,
  sheetSizesKey,
} from "@/rpc/sheet-sizes";
import { suppliersAtom } from "@/rpc/suppliers";

export const Route = createFileRoute("/_staff/setup/sheet-limits")({
  component: SheetLimitsPage,
});

/**
 * The smallest and largest sheet each supplier makes, which Edit item checks an order sheet
 * against, and the sheet to aim for (Trello card 101).
 */
function SheetLimitsPage() {
  const canEdit = useAccess().canCall("saveSupplierSheetLimit");
  const { on, add, edit, close } = useRowDialog<SupplierSheetLimit>();
  const [editingTarget, setEditingTarget] = useState(false);
  const closeTarget = () => setEditingTarget(false);
  const remove = useConfirmed(removeSupplierSheetLimitMutation, [sheetSizesKey]);

  const columns: ReadonlyArray<Column<SupplierSheetLimit>> = [
    supplierColumn,
    column("Code", (l) => l.supplierCode),
    figures("Min width", (l) => l.minWidth16ths, formatSixteenths),
    figures("Min length", (l) => l.minLength16ths, formatSixteenths),
    figures("Max width", (l) => l.maxWidth16ths, formatSixteenths),
    figures("Max length", (l) => l.maxLength16ths, formatSixteenths),
    {
      header: "Last changed",
      cell: (l) => formatDate(new Date(l.updatedAt)),
      sort: (l) => new Date(l.updatedAt).getTime(),
      priority: 3,
    },
    column("Changed by", (l) => l.updatedBy, text, { priority: 3 }),
    ...lastColumn<SupplierSheetLimit>(
      canEdit,
      (l) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only keeps clicks off the row
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <EditButton of={l.supplierName} onClick={() => edit(l)} />
          <ConfirmButton
            variant="ghost"
            size="sm"
            aria-label={`Remove ${l.supplierName}`}
            title={`Remove ${l.supplierName}'s sheet limits?`}
            description="Edit item stops checking order sheets against this supplier."
            confirmLabel="Remove limits"
            onConfirm={() =>
              remove({ supplierCode: l.supplierCode }, `${l.supplierName} taken off`)
            }
          >
            Remove
          </ConfirmButton>
        </div>
      ),
      { keep: true, className: "text-right" },
    ),
  ];

  return (
    <Page
      title="Supplier sheet limits"
      history="sheetLimits"
      description="The smallest and largest sheet each board supplier makes. Edit item checks an item's order sheet against its board supplier's limits, width to width and length to length, and says which suppliers can make it. A change applies from then on; POs already sent keep their sheet."
      actions={canEdit && <AddButton onClick={add}>Add supplier</AddButton>}
    >
      <QueryView atom={sheetSizeSetupAtom}>
        {(setup) => (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <TargetCard setup={setup} canEdit={canEdit} onEdit={() => setEditingTarget(true)} />
            <DataTable
              rows={setup.limits}
              columns={columns}
              rowKey={(l) => l.supplierCode}
              onRowClick={canEdit ? edit : undefined}
              empty="No supplier sheet limits yet. Add each board supplier's smallest and largest sheet."
            />
            <DialogFor on={on} onClose={close} className="sm:max-w-md">
              {({ row }) => (
                <LimitForm
                  limit={row}
                  taken={setup.limits.map((l) => l.supplierCode)}
                  onDone={close}
                />
              )}
            </DialogFor>
            <DialogFor on={editingTarget || null} onClose={closeTarget} className="sm:max-w-md">
              {() => <TargetForm setup={setup} onDone={closeTarget} />}
            </DialogFor>
          </div>
        )}
      </QueryView>
    </Page>
  );
}

function TargetCard({
  setup,
  canEdit,
  onEdit,
}: {
  readonly setup: SheetSizeSetup;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
}) {
  const w = formatSixteenths(setup.targetWidth16ths);
  const l = formatSixteenths(setup.targetLength16ths);
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3"
      data-testid="sheet-target"
    >
      <div className="grid gap-0.5 text-sm">
        <div>
          <span className="text-muted-foreground">Order sheet to aim for: </span>
          <span className="font-medium tabular">
            {w} × {l}
          </span>
          <span className="text-muted-foreground">
            {" "}
            or {l} × {w}: it ships easily
          </span>
        </div>
        <div>
          <span className="text-muted-foreground">A full die cut starts with </span>
          <span className="font-medium tabular">{formatSixteenths(setup.dieTrim16ths)}</span>
          <span className="text-muted-foreground"> trim each way</span>
        </div>
        <div className="text-muted-foreground text-xs">
          Last changed {formatDate(new Date(setup.updatedAt))}
          {setup.updatedBy && ` · ${setup.updatedBy}`}
        </div>
      </div>
      {canEdit && (
        <Button variant="outline" size="sm" onClick={onEdit}>
          <PencilIcon />
          Change
        </Button>
      )}
    </div>
  );
}

/** The sizes typed in inches, as sixteenths (a blank is 0); null when one isn't a size. */
const sizesOf = <K extends string>(typed: Record<K, string>) => {
  const sizes = Object.entries<string>(typed).map(
    ([name, size]) => [name, size.trim() === "" ? 0 : parseSixteenths(size)] as const,
  );
  return sizes.some(([, size]) => size == null)
    ? null
    : (Object.fromEntries(sizes) as Record<K, number>);
};

/** A form's boxes for sizes in inches, which open on what is set (`kept`). */
function useSizes<K extends string>(kept: Record<K, number>) {
  const id = useId();
  const [typed, setTyped] = useState(
    () =>
      Object.fromEntries(
        Object.entries<number>(kept).map(([name, size]) => [name, sixteenthsText(size)]),
      ) as Record<K, string>,
  );
  const boxes = (labels: Record<K, string>) => (
    <div className="grid grid-cols-2 gap-4">
      {(Object.keys(labels) as unknown as ReadonlyArray<K>).map((name) => (
        <LabelledInput
          key={name}
          id={`${id}-${name}`}
          label={labels[name]}
          reads="size"
          inputMode="decimal"
          value={typed[name]}
          onValue={(size) => setTyped((now) => ({ ...now, [name]: size }))}
        />
      ))}
    </div>
  );
  return [typed, boxes] as const;
}

function LimitForm({
  limit,
  taken,
  onDone,
}: {
  readonly limit: SupplierSheetLimit | null;
  readonly taken: ReadonlyArray<string>;
  readonly onDone: () => void;
}) {
  const supplierId = useId();
  const { canCall } = useAccess();
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("pageSuppliers") && limit === null, () => suppliersAtom)),
    () => null as ReadonlyArray<Supplier> | null,
  );
  const [supplierCode, setSupplierCode] = useState<string>(limit?.supplierCode ?? "");
  const code = supplierCode.trim().toUpperCase();
  const save = useSave(saveSupplierSheetLimitMutation, [sheetSizesKey], {
    UnknownReference: () => `There is no supplier ${code}`,
  });
  const [typed, boxes] = useSizes({
    minWidth16ths: limit?.minWidth16ths ?? 0,
    minLength16ths: limit?.minLength16ths ?? 0,
    maxWidth16ths: limit?.maxWidth16ths ?? 0,
    maxLength16ths: limit?.maxLength16ths ?? 0,
  });
  useDirtyDialog(supplierCode !== (limit?.supplierCode ?? ""));
  const choices = (suppliers ?? [])
    .filter((s) => !s.inactive && !taken.includes(s.code))
    .toSorted((a, b) => a.name.localeCompare(b.name));

  const submit = async () => {
    if (code === "") return save.refuse("Choose the supplier");
    const sizes = sizesOf(typed);
    if (sizes === null) return save.refuse("Type each size in inches, like 22.5 or 22 1/2");
    if (!(await save.run({ supplierCode: code, ...sizes }))) return;
    toast.success(limit ? `${limit.supplierName}'s limits saved` : "Supplier added");
    onDone();
  };

  return (
    <SmallForm
      title={limit ? `${limit.supplierName} sheet limits` : "Add a supplier's sheet limits"}
      about="Inches. Width runs across the flutes' way and length along; they are never swapped to make a sheet fit."
      save={save}
      label={limit ? "Save" : "Add supplier"}
      onSubmit={submit}
    >
      {limit === null && (
        <Labelled id={supplierId} label="Supplier">
          {suppliers === null ? (
            <Input
              id={supplierId}
              value={supplierCode}
              placeholder="Supplier code"
              onChange={(e) => setSupplierCode(e.target.value.toUpperCase())}
            />
          ) : (
            <Choice
              value={supplierCode}
              onChange={setSupplierCode}
              options={choices.map((s) => [s.code, `${s.name} (${s.code})`])}
              placeholder="Choose a supplier"
              id={supplierId}
              className="w-full"
            />
          )}
        </Labelled>
      )}
      {boxes({
        minWidth16ths: "Min width (in)",
        minLength16ths: "Min length (in)",
        maxWidth16ths: "Max width (in)",
        maxLength16ths: "Max length (in)",
      })}
    </SmallForm>
  );
}

function TargetForm({
  setup: { targetWidth16ths, targetLength16ths, dieTrim16ths },
  onDone,
}: {
  readonly setup: SheetSizeSetup;
  readonly onDone: () => void;
}) {
  const save = useSave(saveSheetSizeSettingsMutation, [sheetSizesKey]);
  const [typed, boxes] = useSizes({ targetWidth16ths, targetLength16ths, dieTrim16ths });

  const submit = async () => {
    const sizes = sizesOf(typed);
    if (sizes === null) return save.refuse("Type each size in inches, like 40 or 47 1/2");
    if (!(await save.run(sizes))) return;
    toast.success("Saved");
    onDone();
  };

  return (
    <SmallForm
      title="Order sheet target and die trim"
      about="Edit item suggests how many press sheets to put on one order sheet, aiming for this size or the other way round."
      save={save}
      label="Save"
      onSubmit={submit}
    >
      {boxes({
        targetWidth16ths: "Target width (in)",
        targetLength16ths: "Target length (in)",
        dieTrim16ths: "Full die cut trim (in)",
      })}
    </SmallForm>
  );
}
