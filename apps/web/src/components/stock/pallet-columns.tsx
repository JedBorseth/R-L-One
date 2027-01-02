import type { StockPallet } from "@rl-one/domain";
import { ForkliftIcon } from "lucide-react";
import type { Column } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import type { MovePalletTarget } from "./move-pallet-dialog";

/** The pallet number typed or scanned off a load tag ("274", "#274", "P274"); null when it is not one yet. */
export const palletNumber = (text: string): number | null => {
  const match = /^P?\s*#?\s*(\d{1,9})$/i.exec(text.trim());
  const id = match ? Number(match[1]) : 0;
  return id > 0 ? id : null;
};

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
