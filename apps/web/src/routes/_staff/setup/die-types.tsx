import { useAtomSet } from "@effect/atom-react";
import type { DieTypeSetup } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { ToolingKeepTimeForm } from "@/components/setup/tooling-keep-time";
import { StatusBadge } from "@/components/status-badge";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import {
  dieTypesAtom,
  dieTypesKey,
  reorderDieTypesAtom,
  saveDieTypeAtom,
  setDieTypeRetiredAtom,
  toolingKey,
} from "@/rpc/tooling";

export const Route = createFileRoute("/_staff/setup/die-types")({ component: DieTypesPage });

/** Retiring a type that dies have asks first. */
const asks = (type: DieTypeSetup) => !type.retired && type.dieCount > 0;

/**
 * Setup > Die types (Trello card 88): the types a cutting die can be, as the die form and
 * tooling PO lines offer them. Managers add, rename, reorder and retire them; a retired type
 * stays on the dies that have it but can't be picked again.
 */
function DieTypesPage() {
  const canEdit = useAccess().canCall("saveDieType");
  const [editing, setEditing] = useState<{ readonly type: DieTypeSetup | null } | null>(null);
  const reorder = useAtomSet(reorderDieTypesAtom, { mode: "promiseExit" });
  const setRetired = useAtomSet(setDieTypeRetiredAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState<string | null>(null);

  const move = async (types: ReadonlyArray<DieTypeSetup>, index: number, by: -1 | 1) => {
    const codes = types.map((t) => t.code);
    const [code] = codes.splice(index, 1);
    if (code === undefined) return;
    codes.splice(index + by, 0, code);
    setBusy(code);
    const exit = await reorder({ payload: { codes }, reactivityKeys: [dieTypesKey] });
    setBusy(null);
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not move it");
  };

  const retire = async (type: DieTypeSetup, retired: boolean) => {
    setBusy(type.code);
    const exit = await setRetired({
      payload: { code: type.code, retired },
      reactivityKeys: [dieTypesKey, toolingKey],
    });
    setBusy(null);
    if (Exit.isSuccess(exit))
      toast.success(retired ? `${type.name} retired` : `${type.name} back in use`);
    // One with dies asks first, and its dialog stays open to say why not.
    else if (!asks(type)) toast.error(describeExit(exit) ?? "Could not save it");
    return exit;
  };

  const columnsFor = (types: ReadonlyArray<DieTypeSetup>): Array<Column<DieTypeSetup>> => {
    const columns: Array<Column<DieTypeSetup>> = [
      { header: "Die type", cell: (t) => <OneLine className="max-w-64">{t.name}</OneLine> },
      // No sorting: the order is theirs to set, with the arrows.
      { header: "Dies in use", cell: (t) => t.dieCount, numeric: true },
      {
        header: "Status",
        cell: (t) => <StatusBadge status={t.retired ? "retired" : "active"} />,
      },
    ];
    if (!canEdit) return columns;
    columns.push({
      header: "",
      keep: true,
      className: "text-right",
      cell: (t) => {
        const index = types.indexOf(t);
        return (
          <div className="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Move ${t.name} up`}
              disabled={busy !== null || index === 0}
              onClick={(e) => {
                e.stopPropagation();
                void move(types, index, -1);
              }}
            >
              <ArrowUpIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Move ${t.name} down`}
              disabled={busy !== null || index === types.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                void move(types, index, 1);
              }}
            >
              <ArrowDownIcon />
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Rename ${t.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setEditing({ type: t });
              }}
            >
              Rename
            </Button>
            <ConfirmButton
              variant="ghost"
              size="sm"
              aria-label={t.retired ? `Bring back ${t.name}` : `Retire ${t.name}`}
              disabled={busy !== null}
              title={`Retire ${t.name}? It is in use.`}
              description={`${t.dieCount} ${t.dieCount === 1 ? "die has" : "dies have"} this type and ${t.dieCount === 1 ? "keeps" : "keep"} it. It can't be picked for another die until you bring it back.`}
              confirmLabel="Retire it"
              // Nothing has it, or it is being brought back: nothing to ask.
              skip={!asks(t)}
              onConfirm={() => retire(t, !t.retired)}
            >
              {busy === t.code && <Loader2Icon className="animate-spin" />}
              {t.retired ? "Bring back" : "Retire"}
            </ConfirmButton>
          </div>
        );
      },
    });
    return columns;
  };

  return (
    <Page
      title="Die types"
      history="dieTypes"
      description="The types a cutting die can be, in the order the die form lists them. A retired type stays on the dies that have it but can't be picked for a die again."
      actions={
        canEdit && (
          <Button size="sm" className="h-8" onClick={() => setEditing({ type: null })}>
            <PlusIcon />
            New die type
          </Button>
        )
      }
    >
      <DieTypeDialog
        open={editing !== null}
        type={editing?.type ?? null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <QueryView atom={dieTypesAtom}>
        {(types) => (
          <DataTable
            rows={types}
            columns={columnsFor(types)}
            rowKey={(t) => t.code}
            onRowClick={canEdit ? (type) => setEditing({ type }) : undefined}
            empty="No die types yet."
          />
        )}
      </QueryView>
      <Section
        title="Keeping dies and plates"
        description="How long a die or printing plate is kept after a job last ran with it. Disposal list on Dies and Printing plates lists the ones past it that no open order or job needs. Nothing is retired by itself."
      >
        <ToolingKeepTimeForm />
      </Section>
    </Page>
  );
}

/** Add a die type, or rename one. */
function DieTypeDialog({
  open,
  type,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly type: DieTypeSetup | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <DieTypeForm key={type?.code ?? "new"} type={type} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DieTypeForm({
  type,
  onDone,
}: {
  readonly type: DieTypeSetup | null;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveDieTypeAtom, { mode: "promiseExit" });
  const [name, setName] = useState(type?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed === "") return setError("Give the die type a name");
    setPending(true);
    setError(null);
    const exit = await save({
      payload: { ...(type ? { code: type.code } : {}), name: trimmed },
      reactivityKeys: [dieTypesKey, toolingKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(type ? `Renamed to ${trimmed}` : `${trimmed} added`);
      onDone();
    } else {
      setError(
        describeExit(exit, {
          AlreadyExists: () => `There is already a die type called ${trimmed}`,
        }),
      );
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
        <DialogTitle>{type ? `Rename ${type.name}` : "New die type"}</DialogTitle>
        <DialogDescription>
          {type
            ? "Every die of this type shows the new name."
            : "It goes to the end of the list; move it where you want it."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="die-type-name">Name</Label>
        <Input
          id="die-type-name"
          value={name}
          maxLength={40}
          autoFocus
          placeholder='e.g. 66" Rotary'
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2Icon className="animate-spin" />}
          {type ? "Save" : "Add die type"}
        </Button>
      </DialogFooter>
    </form>
  );
}
