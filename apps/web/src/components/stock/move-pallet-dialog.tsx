import { useAtomSet } from "@effect/atom-react";
import type { Code, StockPallet } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { MapPinIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Column } from "@/components/data-table";
import { LocationFilter } from "@/components/report/stock-filters";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatNumber } from "@/lib/format";
import { movePalletsAtom, stockKey } from "@/rpc/stock";
import { stocktakeKey } from "@/rpc/stocktakes";
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";

/** The pallet being moved. */
export interface MovePalletTarget {
  readonly id: number;
  readonly partNo: string;
  readonly quantity: number;
  readonly locationCode: string;
}

/** Move, on an open pallet's row. Board is kept by the sheet, with no location to move it to. */
export const movePalletColumn = (
  onMove: (pallet: MovePalletTarget) => void,
): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) =>
    p.partKind !== "board" && p.quantity > 0 ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Move pallet ${p.id}`}
        onClick={() => onMove(p)}
      >
        <MapPinIcon />
        Move
      </Button>
    ) : null,
});

/** Puts a whole pallet at another location: its count, cost and job hold stay as they are. */
export function MovePalletDialog({
  pallet,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly pallet: MovePalletTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={pallet !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        {pallet && <MovePalletBody pallet={pallet} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MovePalletBody({
  pallet,
  onDone,
}: {
  readonly pallet: MovePalletTarget;
  readonly onDone: () => void;
}) {
  const move = useAtomSet(movePalletsAtom, { mode: "promiseExit" });
  const [location, setLocation] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError(null);
    if (!location) return setError("Choose where the pallet is going.");
    if (location === pallet.locationCode) return setError(`It is already at ${location}.`);
    setSaving(true);
    const exit = await move({
      payload: { palletIds: [pallet.id], locationCode: location as typeof Code.Type },
      reactivityKeys: [stockKey, stocktakeKey],
    });
    setSaving(false);
    if (Exit.isFailure(exit)) return setError(mutationErrorMessage(exit.cause));
    toast.success(`Pallet #${pallet.id} moved to ${location}`);
    onDone();
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Move pallet #{pallet.id}</DialogTitle>
        <DialogDescription>
          {formatNumber(pallet.quantity)} × <span className="font-mono">{pallet.partNo}</span>, now
          at {pallet.locationCode}. The whole pallet moves; its quantity, cost and job stay.
        </DialogDescription>
      </DialogHeader>
      <LocationFilter value={location} onChange={setLocation} />
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Move pallet
        </Button>
      </DialogFooter>
    </form>
  );
}
