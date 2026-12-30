import {
  type PurchaseOrderBookLine,
  type PurchaseOrderLine,
  type PurchaseOrderType,
  receiptPallets,
} from "@rl-one/domain";
import { useState } from "react";
import { useDirtyDialog } from "@/components/confirm";
import {
  expandRows,
  PalletQuantities,
  type PalletRow,
  palletRows,
  palletSplitOf,
  palletsText,
} from "@/components/production/pallet-quantities";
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

/**
 * Whether a line's receipt can be split over pallets: stocked lines only, and never board,
 * which is kept by the sheet, or rolls, which go in one pallet a roll by weight.
 */
export const takesPallets = (
  poType: PurchaseOrderType,
  line: Pick<PurchaseOrderLine, "partId" | "priceBasis">,
) => line.partId !== null && poType !== "board" && line.priceBasis !== "per_ton";

/** The pallets a typed breakdown makes of a receipt of `quantity`, or what is wrong with it. */
export const typedPallets = (
  quantity: number,
  rows: ReadonlyArray<PalletRow>,
):
  | { readonly pallets: ReadonlyArray<{ readonly quantity: number }> }
  | { readonly problem: string } => {
  const split = palletSplitOf(quantity, 0, rows, () => {});
  if (split.problem !== null) return { problem: split.problem };
  // Stock is kept to two decimals, so a finer figure would round on each pallet.
  if (split.quantities.some((q) => Math.abs(q - Math.round(q * 100) / 100) > 1e-9)) {
    return { problem: "pallet quantities take at most 2 decimals." };
  }
  // Exactly, where the table allows half a hundredth.
  if (Math.abs(split.total - quantity) > 1e-6) {
    return {
      problem: `the pallets add up to ${formatNumber(split.total)}, not ${formatNumber(quantity)}.`,
    };
  }
  return { pallets: split.quantities.map((q) => ({ quantity: q })) };
};

/**
 * The pallets a line on Receive by supplier goes into stock on, in words, and the way to change
 * them. `rows` is the breakdown typed for it, null while it follows the item's pallet quantity.
 */
export function LinePallets({
  row,
  quantity,
  rows,
  onChange,
}: {
  readonly row: PurchaseOrderBookLine;
  readonly quantity: number;
  readonly rows: ReadonlyArray<PalletRow> | null;
  readonly onChange: (rows: ReadonlyArray<PalletRow> | null) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!takesPallets(row.poType, row) || !(quantity > 0)) return "—";
  const typed = rows === null ? null : expandRows(rows);
  // The quantity received was changed after the breakdown was typed.
  const wrong = rows !== null && "problem" in typedPallets(quantity, rows);
  const text = palletsText(typed ?? receiptPallets(quantity, row.palletQty ?? 0));
  return (
    <>
      <Button
        type="button"
        variant="link"
        size="sm"
        className={wrong ? "text-critical-ink h-auto p-0" : "h-auto p-0"}
        aria-label={`${text}: change the pallets of PO ${row.poNo} line ${row.lineNo}`}
        onClick={() => setOpen(true)}
      >
        {text}
        {wrong && ", check"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Pallets for PO {row.poNo} line {row.lineNo}
            </DialogTitle>
            <DialogDescription>
              {formatNumber(quantity)} of {row.partNo ?? row.description}: how many pallets it came
              on, and how many on each.
            </DialogDescription>
          </DialogHeader>
          {open && (
            <PalletsForm
              quantity={quantity}
              perPallet={row.palletQty ?? 0}
              rows={rows}
              onCancel={() => setOpen(false)}
              onSave={(next) => {
                onChange(next);
                setOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PalletsForm({
  quantity,
  perPallet,
  rows,
  onCancel,
  onSave,
}: {
  readonly quantity: number;
  readonly perPallet: number;
  readonly rows: ReadonlyArray<PalletRow> | null;
  readonly onCancel: () => void;
  readonly onSave: (rows: ReadonlyArray<PalletRow> | null) => void;
}) {
  const filled = palletRows(receiptPallets(quantity, perPallet));
  const [draft, setDraft] = useState(rows);
  useDirtyDialog(JSON.stringify(draft) !== JSON.stringify(rows));
  const shown = draft ?? filled;
  const result = typedPallets(quantity, shown);
  const split = { ...palletSplitOf(quantity, perPallet, shown, setDraft), own: draft !== null };
  return (
    <>
      <PalletQuantities autoFocus split={split} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Back
        </Button>
        <Button type="button" disabled={"problem" in result} onClick={() => onSave(draft)}>
          Use these pallets
        </Button>
      </DialogFooter>
    </>
  );
}
