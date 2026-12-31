import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { StockPallet } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ForkliftIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Column } from "@/components/data-table";
import { touchDialog } from "@/components/floor/touch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";
import { loadTagsAtom, locationCodesAtom, movePalletAtom, stockKey } from "@/rpc/stock";
import { stocktakeKey } from "@/rpc/stocktakes";
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";

/** The pallet a row's Move button opens the dialog with. */
export interface MovePalletTarget {
  readonly id: number;
  readonly partNo: string;
  readonly quantity: number;
  readonly locationCode: string;
}

/** The pallet number typed or scanned off a load tag; null when it is not one yet. */
export const palletNumber = (text: string): number | null => {
  const match = /^#?\s*(\d{1,9})$/.exec(text.trim());
  const id = match ? Number(match[1]) : 0;
  return id > 0 ? id : null;
};

/**
 * Put a pallet away, or move it: its number (from the list, or typed or scanned off its load
 * tag), then the location, which saves. Nothing about the pallet changes but where it is.
 */
export function MovePalletDialog({
  open,
  onOpenChange,
  pallet = null,
  touch = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Left out, the dialog asks for the pallet's number. */
  readonly pallet?: MovePalletTarget | null;
  /** Sized for a gloved thumb, on the forklift's tablet. */
  readonly touch?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={touch ? touchDialog : "sm:max-w-[480px]"}>
        {open && <MovePalletBody pallet={pallet} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MovePalletBody({
  pallet,
  onDone,
}: {
  readonly pallet: MovePalletTarget | null;
  readonly onDone: () => void;
}) {
  const move = useAtomSet(movePalletAtom, { mode: "promiseExit" });
  // The number is looked up when Enter ends it: a scanner presses it after the last digit.
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState<number | null>(null);
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const palletId = pallet?.id ?? asked;
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []).filter(
    (l) => l.active,
  );
  const wanted = filter.trim().toLowerCase();
  const shown = locations.filter(
    (l) => l.code.toLowerCase().includes(wanted) || l.description.toLowerCase().includes(wanted),
  );

  const save = async (locationCode: (typeof locations)[number]["code"]) => {
    if (palletId === null) return;
    setSaving(locationCode);
    setError(null);
    const exit = await move({
      payload: { palletId, locationCode },
      reactivityKeys: [stockKey, stocktakeKey],
    });
    setSaving(null);
    if (Exit.isSuccess(exit)) {
      toast.success(`Pallet #${palletId} is at ${exit.value.locationCode}`);
      onDone();
    } else setError(mutationErrorMessage(exit.cause));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {palletId === null ? "Move a pallet" : `Move pallet #${palletId}`}
        </DialogTitle>
        <DialogDescription>
          {pallet
            ? `${formatNumber(pallet.quantity)} of ${pallet.partNo}, now at ${pallet.locationCode}. Pick where it goes.`
            : "Scan its load tag, or type the pallet number and press Find. Then pick where it goes."}
        </DialogDescription>
      </DialogHeader>
      {pallet === null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const id = palletNumber(typed);
            setAsked(id);
            setError(id === null ? "Enter the pallet number from its load tag." : null);
          }}
        >
          <Field>
            <FieldLabel htmlFor="move-pallet-no">Pallet number</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="move-pallet-no"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={typed}
                onChange={(e) => {
                  setTyped(e.currentTarget.value);
                  setAsked(null);
                  setError(null);
                }}
              />
              <Button type="submit" variant="outline">
                Find
              </Button>
            </div>
            {asked !== null && <FoundPallet palletId={asked} />}
          </Field>
        </form>
      )}
      <FormAlert message={error} />
      {palletId !== null && (
        <Field>
          <FieldLabel htmlFor="move-pallet-filter">Where to</FieldLabel>
          <Input
            id="move-pallet-filter"
            autoComplete="off"
            placeholder="Location code or name"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
          />
          <ul
            aria-label="Locations"
            className="grid max-h-[45dvh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3"
          >
            {shown.map((l) => (
              <li key={l.code}>
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-11 w-full flex-col items-start gap-0 whitespace-normal py-2 text-left"
                  disabled={saving !== null || l.code === pallet?.locationCode}
                  onClick={() => void save(l.code)}
                >
                  <span className="font-mono font-semibold">{l.code}</span>
                  {l.description && l.description !== l.code && (
                    <span className="text-muted-foreground text-xs font-normal">
                      {l.description}
                    </span>
                  )}
                </Button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <FieldDescription>No location matches.</FieldDescription>}
        </Field>
      )}
    </>
  );
}

/** What is on the pallet asked for, so the driver sees it is the right one. */
function FoundPallet({ palletId }: { readonly palletId: number }) {
  const tags = useAtomValue(loadTagsAtom([palletId]));
  if (!AsyncResult.isSuccess(tags)) return <FieldDescription>Looking…</FieldDescription>;
  const tag = tags.value[0];
  return tag ? (
    <p className="text-sm font-medium">
      {formatNumber(tag.quantity)} of <span className="font-mono">{tag.partNo}</span>
      {tag.customerName && ` · ${tag.customerName}`}
    </p>
  ) : (
    <p className="text-critical-ink text-sm font-medium">No pallet #{palletId} in stock.</p>
  );
}

/** Move, on an open pallet's row; board is kept by the sheet, with no location. */
export const palletMoveColumn = (
  onMove: (pallet: MovePalletTarget) => void,
): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) =>
    p.partKind !== "board" && p.quantity > 0 && p.closedAt === null ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Move pallet ${p.id}`}
        onClick={() => onMove(p)}
      >
        <ForkliftIcon />
        Move
      </Button>
    ) : null,
});
