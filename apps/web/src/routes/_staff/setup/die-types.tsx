import { useAtomSet } from "@effect/atom-react";
import type { DieTypeSetup } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { DialogFor } from "@/components/dialog-parts";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  AddButton,
  LabelledInput,
  lastColumn,
  SmallForm,
  useRowDialog,
} from "@/components/setup/setup-parts";
import { ToolingKeepTimeForm } from "@/components/setup/tooling-keep-time";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { useSave } from "@/lib/use-save";
import {
  dieTypesAtom,
  dieTypesKey,
  reorderDieTypesAtom,
  saveDieTypeAtom,
  setDieTypeRetiredAtom,
  toolingKey,
} from "@/rpc/tooling";

export const Route = createFileRoute("/_staff/setup/die-types")({ component: DieTypesPage });

const asks = (type: DieTypeSetup) => !type.retired && type.dieCount > 0;

/**
 * The types a cutting die can be (Trello card 88). A retired one stays on the dies that have it.
 */
function DieTypesPage() {
  const canEdit = useAccess().canCall("saveDieType");
  const { on, add, edit, close } = useRowDialog<DieTypeSetup>();
  const reorder = useAtomSet(reorderDieTypesAtom, { mode: "promiseExit" });
  const setRetired = useAtomSet(setDieTypeRetiredAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState<string | null>(null);

  const move = async (types: ReadonlyArray<DieTypeSetup>, { code }: DieTypeSetup, by: -1 | 1) => {
    const codes = types.map((t) => t.code);
    const index = codes.indexOf(code);
    codes.splice(index, 1);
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

  const columnsFor = (types: ReadonlyArray<DieTypeSetup>): ReadonlyArray<Column<DieTypeSetup>> => [
    // No sorting: the order is theirs to set, with the arrows.
    { header: "Die type", cell: (t) => <OneLine className="max-w-64">{t.name}</OneLine> },
    { header: "Dies in use", cell: (t) => t.dieCount, numeric: true },
    { header: "Status", cell: (t) => <StatusBadge status={t.retired ? "retired" : "active"} /> },
    ...lastColumn<DieTypeSetup>(
      canEdit,
      (t) => (
        <div className="flex justify-end gap-1">
          {(
            [
              ["up", -1, types[0], ArrowUpIcon],
              ["down", 1, types.at(-1), ArrowDownIcon],
            ] as const
          ).map(([way, by, last, Icon]) => (
            <Button
              key={way}
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Move ${t.name} ${way}`}
              disabled={busy !== null || t === last}
              onClick={(e) => {
                e.stopPropagation();
                void move(types, t, by);
              }}
            >
              <Icon />
            </Button>
          ))}
          <Button
            variant="outline"
            size="sm"
            aria-label={`Rename ${t.name}`}
            onClick={(e) => {
              e.stopPropagation();
              edit(t);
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
            skip={!asks(t)}
            onConfirm={() => retire(t, !t.retired)}
          >
            {busy === t.code && <Loader2Icon className="animate-spin" />}
            {t.retired ? "Bring back" : "Retire"}
          </ConfirmButton>
        </div>
      ),
      { keep: true, className: "text-right" },
    ),
  ];

  return (
    <Page
      title="Die types"
      history="dieTypes"
      description="The types a cutting die can be, in the order the die form lists them. A retired type stays on the dies that have it but can't be picked for a die again."
      actions={canEdit && <AddButton onClick={add}>New die type</AddButton>}
    >
      <DialogFor on={on} onClose={close} className="sm:max-w-md">
        {({ row }) => <DieTypeForm type={row} onDone={close} />}
      </DialogFor>
      <QueryView atom={dieTypesAtom}>
        {(types) => (
          <DataTable
            rows={types}
            columns={columnsFor(types)}
            rowKey={(t) => t.code}
            onRowClick={canEdit ? edit : undefined}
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

function DieTypeForm({
  type,
  onDone,
}: {
  readonly type: DieTypeSetup | null;
  readonly onDone: () => void;
}) {
  const save = useSave(saveDieTypeAtom, [dieTypesKey, toolingKey], {
    AlreadyExists: () => `There is already a die type called ${name.trim()}`,
  });
  const [name, setName] = useState(type?.name ?? "");

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed === "") return save.refuse("Give the die type a name");
    const saved = await save.run({ ...(type ? { code: type.code } : {}), name: trimmed });
    if (!saved) return;
    toast.success(type ? `Renamed to ${trimmed}` : `${trimmed} added`);
    onDone();
  };

  return (
    <SmallForm
      title={type ? `Rename ${type.name}` : "New die type"}
      about={
        type
          ? "Every die of this type shows the new name."
          : "It goes to the end of the list; move it where you want it."
      }
      save={save}
      label={type ? "Save" : "Add die type"}
      onSubmit={submit}
    >
      <LabelledInput
        id="die-type-name"
        label="Name"
        value={name}
        maxLength={40}
        autoFocus
        placeholder='e.g. 66" Rotary'
        onValue={setName}
      />
    </SmallForm>
  );
}
