import { useAtomSet } from "@effect/atom-react";
import {
  ITEM_FLAG_COLOUR_LABELS,
  ITEM_FLAG_COLOURS,
  type ItemFlag,
  type ItemFlagColour,
  type ItemFlagSetup,
  MAX_FLAGS_PER_ITEM,
  type QuoteTypeId,
  QuoteTypeId as QuoteTypeIdSchema,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { ItemFlagDot } from "@/components/item-flags";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { quoteTypeTitle } from "@/components/quotes/editor/badges";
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
import { cn } from "@/lib/utils";
import {
  deleteItemFlagMutation,
  itemFlagsAtom,
  itemFlagsKey,
  saveItemFlagMutation,
  setItemTypeFlagsMutation,
} from "@/rpc/item-flags";

export const Route = createFileRoute("/_staff/setup/item-flags")({ component: ItemFlagsPage });

/** Every quote sheet type, in the order the New quote menu lists them. */
const ITEM_TYPES: ReadonlyArray<QuoteTypeId> = QuoteTypeIdSchema.literals;

/**
 * Setup > Item flags (Trello card 70): the coloured flags shown next to items, quotes, order
 * lines and jobs, and which flags each quote sheet type gives its items. An item can carry
 * extra flags of its own, set on the item's page.
 */
function ItemFlagsPage() {
  const canEdit = useAccess().canCall("saveItemFlag");
  const [editing, setEditing] = useState<{ readonly flag: ItemFlag | null } | null>(null);
  const remove = useAtomSet(deleteItemFlagMutation, { mode: "promiseExit" });

  const flagColumns: Array<Column<ItemFlag>> = [
    {
      header: "Flag",
      cell: (f) => (
        <span className="inline-flex items-center gap-2">
          <ItemFlagDot flag={f} />
          {f.name}
        </span>
      ),
      sort: (f) => f.name,
    },
    {
      header: "Colour",
      cell: (f) => ITEM_FLAG_COLOUR_LABELS[f.colour],
      sort: (f) => ITEM_FLAG_COLOUR_LABELS[f.colour],
    },
  ];
  if (canEdit) {
    flagColumns.push({
      header: "",
      cell: (f) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Edit ${f.name}`}
            onClick={() => setEditing({ flag: f })}
          >
            Edit
          </Button>
          <ConfirmButton
            variant="ghost"
            size="sm"
            aria-label={`Delete ${f.name}`}
            title={`Delete the ${f.name} flag?`}
            description="It comes off every item type and every item that has it."
            confirmLabel="Delete flag"
            onConfirm={async () => {
              const exit = await remove({ payload: { id: f.id }, reactivityKeys: [itemFlagsKey] });
              if (Exit.isSuccess(exit)) toast.success(`${f.name} deleted`);
              return exit;
            }}
          >
            Delete
          </ConfirmButton>
        </div>
      ),
    });
  }

  return (
    <Page
      title="Item flags"
      history="itemFlags"
      description="Small coloured flags that show what kind of product an item is, next to items, quotes, order lines and jobs across RL One. Flags may share a colour."
      actions={
        canEdit && (
          <Button size="sm" className="h-8" onClick={() => setEditing({ flag: null })}>
            <PlusIcon />
            New flag
          </Button>
        )
      }
    >
      <FlagDialog
        open={editing !== null}
        flag={editing?.flag ?? null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <QueryView atom={itemFlagsAtom}>
        {(setup) => (
          <>
            <Section title="Flags">
              <DataTable
                rows={setup.flags}
                columns={flagColumns}
                rowKey={(f) => String(f.id)}
                onRowClick={canEdit ? (flag) => setEditing({ flag }) : undefined}
                empty="No flags yet."
              />
            </Section>
            <Section
              title="Flags by item type"
              description="An item takes the flags of the quote sheet it was quoted or costed on (else what its style is drawn as). Click a flag to give it to the type or take it off."
            >
              <TypeFlags setup={setup} canEdit={canEdit} />
            </Section>
          </>
        )}
      </QueryView>
    </Page>
  );
}

/** One row per quote sheet type, with every flag as a toggle. */
function TypeFlags({
  setup,
  canEdit,
}: {
  readonly setup: ItemFlagSetup;
  readonly canEdit: boolean;
}) {
  const set = useAtomSet(setItemTypeFlagsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState<QuoteTypeId | null>(null);
  const flagsOf = (type: QuoteTypeId) =>
    setup.types.find((t) => t.itemType === type)?.flagIds ?? [];

  const toggle = async (type: QuoteTypeId, flag: ItemFlag) => {
    const current = flagsOf(type);
    const next = current.includes(flag.id)
      ? current.filter((id) => id !== flag.id)
      : [...current, flag.id];
    if (next.length > MAX_FLAGS_PER_ITEM) {
      toast.error(`A type can have at most ${MAX_FLAGS_PER_ITEM} flags`);
      return;
    }
    setBusy(type);
    const exit = await set({
      payload: { itemType: type, flagIds: next },
      reactivityKeys: [itemFlagsKey],
    });
    setBusy(null);
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not save the flags");
  };

  const columns: Array<Column<QuoteTypeId>> = [
    { header: "Item type", cell: (type) => quoteTypeTitle(type) },
    {
      header: "Flags",
      cell: (type) => {
        const on = flagsOf(type);
        if (!canEdit) {
          const flags = setup.flags.filter((f) => on.includes(f.id));
          return flags.length === 0 ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
              {flags.map((f) => (
                <span key={f.id} className="inline-flex items-center gap-1">
                  <ItemFlagDot flag={f} />
                  {f.name}
                </span>
              ))}
            </span>
          );
        }
        return (
          <fieldset className="flex flex-wrap gap-1.5" aria-label={quoteTypeTitle(type)}>
            {setup.flags.map((f) => {
              const pressed = on.includes(f.id);
              return (
                <Button
                  key={f.id}
                  type="button"
                  size="sm"
                  variant={pressed ? "secondary" : "ghost"}
                  aria-pressed={pressed}
                  disabled={busy === type}
                  className={cn("h-7 gap-1.5 px-2", !pressed && "text-muted-foreground")}
                  onClick={() => void toggle(type, f)}
                >
                  <ItemFlagDot flag={f} className={cn(!pressed && "opacity-40")} />
                  {f.name}
                </Button>
              );
            })}
          </fieldset>
        );
      },
    },
  ];

  return (
    <DataTable rows={ITEM_TYPES} columns={columns} rowKey={(type) => type} empty="No item types." />
  );
}

/** Add a flag, or rename or recolour one. */
function FlagDialog({
  open,
  flag,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly flag: ItemFlag | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <FlagForm key={flag?.id ?? "new"} flag={flag} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FlagForm({
  flag,
  onDone,
}: {
  readonly flag: ItemFlag | null;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveItemFlagMutation, { mode: "promiseExit" });
  const [name, setName] = useState(flag?.name ?? "");
  const [colour, setColour] = useState<ItemFlagColour>(flag?.colour ?? "yellow");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed === "") return setError("Give the flag a name");
    setPending(true);
    setError(null);
    const exit = await save({
      payload: { ...(flag ? { id: flag.id } : {}), name: trimmed, colour },
      reactivityKeys: [itemFlagsKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(flag ? `${trimmed} saved` : `${trimmed} added`);
      onDone();
    } else {
      setError(
        describeExit(exit, {
          AlreadyExists: () => `There is already a flag called ${trimmed}`,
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
        <DialogTitle>{flag ? `Edit ${flag.name}` : "New flag"}</DialogTitle>
        <DialogDescription>A short name and a colour. Flags may share a colour.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="item-flag-name">Name</Label>
        <Input
          id="item-flag-name"
          value={name}
          maxLength={30}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-medium text-sm">Colour</legend>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
          {ITEM_FLAG_COLOURS.map((c) => (
            <Button
              key={c}
              type="button"
              size="sm"
              variant={colour === c ? "secondary" : "ghost"}
              aria-pressed={colour === c}
              className="h-8 justify-start gap-2"
              onClick={() => setColour(c)}
            >
              <ItemFlagDot flag={{ name: ITEM_FLAG_COLOUR_LABELS[c], colour: c }} />
              {ITEM_FLAG_COLOUR_LABELS[c]}
            </Button>
          ))}
        </div>
      </fieldset>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2Icon className="animate-spin" />}
          {flag ? "Save" : "Add flag"}
        </Button>
      </DialogFooter>
    </form>
  );
}
