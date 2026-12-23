import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Ink, PlateInks, Tooling } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { ServerError } from "@/components/estimating/dialog-parts";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { inkKeys, inksAtom, plateInksAtom, setPlateInksAtom } from "@/rpc/ink";

/** Stands for "not linked" in a select, which cannot hold an empty value. */
const NO_INK = "_none";

/**
 * The ink each colour of a plate set prints with (docs/ink.md), so every item on the plate
 * knows which inks its jobs need. A colour not linked yet suggests the ink of the same name.
 */
export function PlateInksDialog({
  plate,
  onOpenChange,
}: {
  readonly plate: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={plate !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {plate && (
          <>
            <DialogHeader>
              <DialogTitle>Inks for plate {plate.number}</DialogTitle>
              <DialogDescription>
                Link each colour to the ink it prints with. Jobs for items on this plate then show
                whether their ink is in, and ink to order proposes what they need.
              </DialogDescription>
            </DialogHeader>
            {plate.colours.length === 0 ? (
              <>
                <p className="text-muted-foreground text-sm">
                  This plate lists no colours. Edit the plate to add them first.
                </p>
                <DialogFooter>
                  <Button variant="outline" onClick={() => onOpenChange(false)}>
                    Close
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <QueryView atom={plateInksAtom(plate.id)}>
                {(links) => <PlateInksForm links={links} onDone={() => onOpenChange(false)} />}
              </QueryView>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function PlateInksForm({
  links,
  onDone,
}: {
  readonly links: PlateInks;
  readonly onDone: () => void;
}) {
  const canEdit = useAccess().canCall("setPlateInks");
  const inks = AsyncResult.getOrElse(useAtomValue(inksAtom()), () => [] as ReadonlyArray<Ink>);
  const save = useAtomSet(setPlateInksAtom, { mode: "promiseExit" });
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** The ink picked for a colour: typed, linked, or the ink of the same name. */
  const pickedFor = (colour: string, partId: number | null) =>
    chosen[colour] ??
    (partId !== null
      ? String(partId)
      : String(inks.find((i) => sameName(i.colour, colour))?.partId ?? NO_INK));

  const submit = async () => {
    setError(null);
    setBusy(true);
    const exit = await save({
      payload: {
        toolingId: links.toolingId,
        links: links.colours.map((c) => {
          const v = pickedFor(c.colour, c.partId);
          return { colour: c.colour, partId: v === NO_INK ? null : Number(v) };
        }),
      },
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Inks saved for plate ${links.number}`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-3">
        {links.colours.map((c, index) => {
          const id = `plate-ink-${index}`;
          const value = pickedFor(c.colour, c.partId);
          const suggested = c.partId === null && chosen[c.colour] === undefined && value !== NO_INK;
          return (
            <div key={c.colour} className="grid gap-1.5 sm:grid-cols-[10rem_1fr] sm:items-center">
              <Label htmlFor={id}>{c.colour}</Label>
              <div>
                <Select
                  value={value}
                  disabled={!canEdit}
                  onValueChange={(v) => setChosen((prev) => ({ ...prev, [c.colour]: v }))}
                >
                  <SelectTrigger id={id} className="w-full" aria-label={`Ink for ${c.colour}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_INK}>Not linked</SelectItem>
                    {inks.map((i) => (
                      <SelectItem key={i.partId} value={String(i.partId)}>
                        {i.colour}
                        {i.customerName ? ` (${i.customerName})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {suggested && (
                  <p className="text-muted-foreground mt-1 text-xs">
                    Suggested by name; saved when you save.
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {inks.length === 0 && (
        <p className="text-muted-foreground text-sm">No inks yet: add them on Stock, Ink first.</p>
      )}
      <ServerError message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {canEdit ? "Cancel" : "Close"}
        </Button>
        {canEdit && (
          <Button type="submit" disabled={busy}>
            Save inks
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
