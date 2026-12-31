import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SheetSizeSetup, Supplier, SupplierSheetLimit } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PencilIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmButton, useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { SupplierLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { formatSixteenths, parseSixteenths, sixteenthsText } from "@/components/specs/spec-format";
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
import { formatDate } from "@/lib/format";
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

const changedText = (by: string | null, at: string) =>
  `${formatDate(new Date(at))}${by ? ` · ${by}` : ""}`;

/**
 * Setup > Supplier sheet limits (Trello card 101): the smallest and largest sheet each board
 * supplier makes, width to width and length to length, which Edit item checks an order sheet
 * against; and the order sheet to aim for when several press sheets go on one, with the trim a
 * full die cut starts with. Managers change any number, and add or remove a supplier.
 */
function SheetLimitsPage() {
  const canEdit = useAccess().canCall("saveSupplierSheetLimit");
  const [editing, setEditing] = useState<{ readonly limit: SupplierSheetLimit | null } | null>(
    null,
  );
  const [editingTarget, setEditingTarget] = useState(false);
  const remove = useAtomSet(removeSupplierSheetLimitMutation, { mode: "promiseExit" });

  const removeLimit = async (limit: SupplierSheetLimit) => {
    const exit = await remove({
      payload: { supplierCode: limit.supplierCode },
      reactivityKeys: [sheetSizesKey],
    });
    if (Exit.isSuccess(exit)) toast.success(`${limit.supplierName} taken off`);
    return exit;
  };

  const columns: Array<Column<SupplierSheetLimit>> = [
    {
      header: "Supplier",
      cell: (l) => (
        <OneLine text={l.supplierName}>
          <SupplierLink code={l.supplierCode}>{l.supplierName}</SupplierLink>
        </OneLine>
      ),
      sort: (l) => l.supplierName,
    },
    { header: "Code", cell: (l) => l.supplierCode, sort: (l) => l.supplierCode },
    {
      header: "Min width",
      cell: (l) => formatSixteenths(l.minWidth16ths),
      sort: (l) => l.minWidth16ths,
      numeric: true,
    },
    {
      header: "Min length",
      cell: (l) => formatSixteenths(l.minLength16ths),
      sort: (l) => l.minLength16ths,
      numeric: true,
    },
    {
      header: "Max width",
      cell: (l) => formatSixteenths(l.maxWidth16ths),
      sort: (l) => l.maxWidth16ths,
      numeric: true,
    },
    {
      header: "Max length",
      cell: (l) => formatSixteenths(l.maxLength16ths),
      sort: (l) => l.maxLength16ths,
      numeric: true,
    },
    {
      header: "Last changed",
      cell: (l) => formatDate(new Date(l.updatedAt)),
      sort: (l) => new Date(l.updatedAt).getTime(),
      priority: 3,
    },
    {
      header: "Changed by",
      cell: (l) => l.updatedBy ?? "—",
      sort: (l) => l.updatedBy,
      priority: 3,
    },
  ];
  if (canEdit) {
    columns.push({
      header: "",
      keep: true,
      className: "text-right",
      cell: (l) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only keeps clicks off the row
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Edit ${l.supplierName}`}
            onClick={(e) => {
              e.stopPropagation();
              setEditing({ limit: l });
            }}
          >
            Edit
          </Button>
          <ConfirmButton
            variant="ghost"
            size="sm"
            aria-label={`Remove ${l.supplierName}`}
            title={`Remove ${l.supplierName}'s sheet limits?`}
            description="Edit item stops checking order sheets against this supplier."
            confirmLabel="Remove limits"
            onConfirm={() => removeLimit(l)}
          >
            Remove
          </ConfirmButton>
        </div>
      ),
    });
  }

  return (
    <Page
      title="Supplier sheet limits"
      history="sheetLimits"
      description="The smallest and largest sheet each board supplier makes. Edit item checks an item's order sheet against its board supplier's limits, width to width and length to length, and says which suppliers can make it. A change applies from then on; POs already sent keep their sheet."
      actions={
        canEdit && (
          <Button size="sm" className="h-8" onClick={() => setEditing({ limit: null })}>
            <PlusIcon />
            Add supplier
          </Button>
        )
      }
    >
      <QueryView atom={sheetSizeSetupAtom}>
        {(setup) => (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <TargetCard setup={setup} canEdit={canEdit} onEdit={() => setEditingTarget(true)} />
            <DataTable
              rows={setup.limits}
              columns={columns}
              rowKey={(l) => l.supplierCode}
              onRowClick={canEdit ? (limit) => setEditing({ limit }) : undefined}
              empty="No supplier sheet limits yet. Add each board supplier's smallest and largest sheet."
            />
            <LimitDialog
              open={editing !== null}
              limit={editing?.limit ?? null}
              taken={setup.limits.map((l) => l.supplierCode as string)}
              onOpenChange={(open) => !open && setEditing(null)}
            />
            <TargetDialog open={editingTarget} setup={setup} onOpenChange={setEditingTarget} />
          </div>
        )}
      </QueryView>
    </Page>
  );
}

/** The order sheet to aim for and the starting die trim. */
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
          Last changed {changedText(setup.updatedBy, setup.updatedAt)}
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

/** Inches typed in, as sixteenths; null when it isn't a size. */
const sizeOf = (text: string): number | null => {
  if (text.trim() === "") return 0;
  return parseSixteenths(text) ?? null;
};

function LimitDialog({
  open,
  limit,
  taken,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly limit: SupplierSheetLimit | null;
  readonly taken: ReadonlyArray<string>;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <LimitForm
            key={limit?.supplierCode ?? "new"}
            limit={limit}
            taken={taken}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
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
  const ids = useId();
  const { canCall } = useAccess();
  const suppliers = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("pageSuppliers") && limit === null, () => suppliersAtom)),
    () => null as ReadonlyArray<Supplier> | null,
  );
  const save = useAtomSet(saveSupplierSheetLimitMutation, { mode: "promiseExit" });
  const [supplierCode, setSupplierCode] = useState<string>(limit?.supplierCode ?? "");
  const [sizes, setSizes] = useState({
    minWidth: sixteenthsText(limit?.minWidth16ths ?? 0),
    minLength: sixteenthsText(limit?.minLength16ths ?? 0),
    maxWidth: sixteenthsText(limit?.maxWidth16ths ?? 0),
    maxLength: sixteenthsText(limit?.maxLength16ths ?? 0),
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useDirtyDialog(supplierCode !== (limit?.supplierCode ?? ""));
  const choices = (suppliers ?? [])
    .filter((s) => !s.inactive && !taken.includes(s.code))
    .toSorted((a, b) => a.name.localeCompare(b.name));

  const submit = async () => {
    const code = supplierCode.trim().toUpperCase();
    if (code === "") return setError("Choose the supplier");
    const minWidth = sizeOf(sizes.minWidth);
    const minLength = sizeOf(sizes.minLength);
    const maxWidth = sizeOf(sizes.maxWidth);
    const maxLength = sizeOf(sizes.maxLength);
    if (minWidth === null || minLength === null || maxWidth === null || maxLength === null) {
      return setError("Type each size in inches, like 22.5 or 22 1/2");
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: {
        supplierCode: code,
        minWidth16ths: minWidth,
        minLength16ths: minLength,
        maxWidth16ths: maxWidth,
        maxLength16ths: maxLength,
      },
      reactivityKeys: [sheetSizesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(limit ? `${limit.supplierName}'s limits saved` : "Supplier added");
      onDone();
    } else {
      setError(
        describeExit(exit, {
          UnknownReference: () => `There is no supplier ${code}`,
        }),
      );
    }
  };

  const field = (key: keyof typeof sizes, label: string) => (
    <div className="grid gap-2">
      <Label htmlFor={`${ids}-${key}`}>{label}</Label>
      <Input
        reads="size"
        id={`${ids}-${key}`}
        inputMode="decimal"
        value={sizes[key]}
        onChange={(e) => setSizes((s) => ({ ...s, [key]: e.target.value }))}
      />
    </div>
  );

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
          {limit ? `${limit.supplierName} sheet limits` : "Add a supplier's sheet limits"}
        </DialogTitle>
        <DialogDescription>
          Inches. Width runs across the flutes' way and length along; they are never swapped to make
          a sheet fit.
        </DialogDescription>
      </DialogHeader>
      {limit === null && (
        <div className="grid gap-2">
          <Label htmlFor={`${ids}-supplier`}>Supplier</Label>
          {suppliers === null ? (
            <Input
              id={`${ids}-supplier`}
              value={supplierCode}
              placeholder="Supplier code"
              onChange={(e) => setSupplierCode(e.target.value.toUpperCase())}
            />
          ) : (
            <Select value={supplierCode} onValueChange={setSupplierCode}>
              <SelectTrigger id={`${ids}-supplier`} className="w-full">
                <SelectValue placeholder="Choose a supplier" />
              </SelectTrigger>
              <SelectContent>
                {choices.map((s) => (
                  <SelectItem key={s.code} value={s.code}>
                    {s.name} ({s.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        {field("minWidth", "Min width (in)")}
        {field("minLength", "Min length (in)")}
        {field("maxWidth", "Max width (in)")}
        {field("maxLength", "Max length (in)")}
      </div>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2Icon className="animate-spin" />}
          {limit ? "Save" : "Add supplier"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TargetDialog({
  open,
  setup,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly setup: SheetSizeSetup;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <TargetForm setup={setup} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TargetForm({
  setup,
  onDone,
}: {
  readonly setup: SheetSizeSetup;
  readonly onDone: () => void;
}) {
  const ids = useId();
  const save = useAtomSet(saveSheetSizeSettingsMutation, { mode: "promiseExit" });
  const [width, setWidth] = useState(sixteenthsText(setup.targetWidth16ths));
  const [length, setLength] = useState(sixteenthsText(setup.targetLength16ths));
  const [trim, setTrim] = useState(sixteenthsText(setup.dieTrim16ths));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    const w = sizeOf(width);
    const l = sizeOf(length);
    const t = sizeOf(trim);
    if (w === null || l === null || t === null) {
      return setError("Type each size in inches, like 40 or 47 1/2");
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: { targetWidth16ths: w, targetLength16ths: l, dieTrim16ths: t },
      reactivityKeys: [sheetSizesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Saved");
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
        <DialogTitle>Order sheet target and die trim</DialogTitle>
        <DialogDescription>
          Edit item suggests how many press sheets to put on one order sheet, aiming for this size
          or the other way round.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-4">
        <div className="grid gap-2">
          <Label htmlFor={`${ids}-w`}>Target width (in)</Label>
          <Input
            reads="size"
            id={`${ids}-w`}
            inputMode="decimal"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${ids}-l`}>Target length (in)</Label>
          <Input
            reads="size"
            id={`${ids}-l`}
            inputMode="decimal"
            value={length}
            onChange={(e) => setLength(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${ids}-t`}>Full die cut trim (in)</Label>
          <Input
            reads="size"
            id={`${ids}-t`}
            inputMode="decimal"
            value={trim}
            onChange={(e) => setTrim(e.target.value)}
          />
        </div>
      </div>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
