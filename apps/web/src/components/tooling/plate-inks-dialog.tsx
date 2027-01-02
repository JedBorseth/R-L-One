import { useAtomValue } from "@effect/atom-react";
import type { Ink, PlateInks, Tooling } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Choice, type Option } from "@/components/choice";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import { inkKeys, inksAtom, plateInksAtom, setPlateInksAtom } from "@/rpc/ink";
import type { ToolDialogProps } from "./tooling-repair-dialogs";

/** Stands for "not linked" in a select, which cannot hold an empty value. */
const NO_INK = "_none";

/**
 * The ink each colour of a plate set prints with (docs/ink.md), so every item on the plate
 * knows which inks its jobs need. A colour not linked yet suggests the ink of the same name.
 */
export function PlateInksDialog({ tool, onClose }: ToolDialogProps<Tooling>) {
  return (
    <DialogFor on={tool} onClose={onClose} className="sm:max-w-[560px]">
      {(plate) => (
        <>
          <DialogHead title={`Inks for plate ${plate.number}`}>
            Link each colour to the ink it prints with. Jobs for items on this plate then show
            whether their ink is in, and ink to order proposes what they need.
          </DialogHead>
          {plate.colours.length === 0 ? (
            <>
              <p className="text-muted-foreground text-sm">
                This plate lists no colours. Edit the plate to add them first.
              </p>
              <DialogButtons onCancel={onClose} cancel="Close" />
            </>
          ) : (
            <QueryView atom={plateInksAtom(plate.id)}>
              {(links) => <PlateInksForm links={links} onDone={onClose} />}
            </QueryView>
          )}
        </>
      )}
    </DialogFor>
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
  const save = useSave(setPlateInksAtom, inkKeys);
  const [chosen, setChosen] = useState<Record<string, string>>({});

  /** The ink picked for a colour: typed, linked, or the ink of the same name. */
  const pickedFor = (colour: string, partId: number | null) =>
    chosen[colour] ??
    String(partId ?? inks.find((i) => sameName(i.colour, colour))?.partId ?? NO_INK);

  const submit = async () => {
    const saved = await save.run({
      toolingId: links.toolingId,
      links: links.colours.map((c) => {
        const v = pickedFor(c.colour, c.partId);
        return { colour: c.colour, partId: v === NO_INK ? null : Number(v) };
      }),
    });
    if (!saved) return;
    toast.success(`Inks saved for plate ${links.number}`);
    onDone();
  };

  return (
    <form className="grid gap-4" onSubmit={submits(submit)}>
      <div className="grid gap-3">
        {links.colours.map((c, index) => {
          const id = `plate-ink-${index}`;
          const value = pickedFor(c.colour, c.partId);
          const suggested = c.partId === null && chosen[c.colour] === undefined && value !== NO_INK;
          return (
            <Labelled
              key={c.colour}
              tight
              id={id}
              label={c.colour}
              className="sm:grid-cols-[10rem_1fr] sm:items-center"
            >
              <div>
                <Choice
                  value={value}
                  onChange={(v) => setChosen((prev) => ({ ...prev, [c.colour]: v }))}
                  options={[
                    [NO_INK, "Not linked"],
                    ...inks.map(
                      (i): Option<string> => [
                        String(i.partId),
                        i.customerName ? `${i.colour} (${i.customerName})` : i.colour,
                      ],
                    ),
                  ]}
                  disabled={!canEdit}
                  id={id}
                  className="w-full"
                  aria-label={`Ink for ${c.colour}`}
                />
                {suggested && (
                  <p className="text-muted-foreground mt-1 text-xs">
                    Suggested by name; saved when you save.
                  </p>
                )}
              </div>
            </Labelled>
          );
        })}
      </div>
      {inks.length === 0 && (
        <p className="text-muted-foreground text-sm">No inks yet: add them on Stock, Ink first.</p>
      )}
      <Refusal message={save.error} />
      <DialogButtons onCancel={onDone} cancel={canEdit ? "Cancel" : "Close"}>
        {canEdit && (
          <Button type="submit" disabled={save.busy}>
            Save inks
          </Button>
        )}
      </DialogButtons>
    </form>
  );
}
