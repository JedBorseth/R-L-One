import type { StockPallet } from "@rl-one/domain";
import { ScissorsIcon } from "lucide-react";
import type { Column } from "@/components/data-table";
import { JobLink, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { LoadTagLink } from "@/components/stock/load-tag-link";
import type { SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { Button } from "@/components/ui/button";
import { stockReference } from "@/lib/format";
import { describeSheets } from "@/lib/units";

export const jobOrFree = (woNo: number | null) => (woNo ? <JobLink woNo={woNo} /> : "Free");

export const referenceColumn = (priority: 1 | 2): Column<{ readonly reference: string }> => ({
  header: "Reference",
  cell: (row) => <OneLine>{stockReference(row.reference)}</OneLine>,
  sort: (row) => row.reference,
  priority,
});

/** An open pallet has one: board is kept by the sheet and has none. */
export const hasLoadTag = (p: StockPallet) => p.partKind !== "board" && p.quantity > 0;

export const loadTagColumn: Column<StockPallet> = {
  header: "",
  keep: true,
  cell: (p) =>
    hasLoadTag(p) ? (
      <LoadTagLink
        palletIds={[p.id]}
        label={`Load tag for pallet ${p.id}`}
        size="sm"
        variant="ghost"
      />
    ) : null,
};

export const splitColumn = (
  onSplit: (pallet: SplitPalletTarget) => void,
  offered: (pallet: StockPallet) => boolean = () => true,
): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) =>
    offered(p) ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Split pallet ${p.id}`}
        disabled={p.quantity <= 1}
        onClick={() =>
          onSplit({ id: p.id, partNo: p.partNo, quantity: p.quantity, jobNo: p.jobNo })
        }
      >
        <ScissorsIcon />
        Split
      </Button>
    ) : null,
});

export const sheetsColumn = (
  header: string,
): Column<{ readonly partId: number } & Parameters<typeof describeSheets>[0]> => ({
  header,
  cell: (row) => <PartLink partId={row.partId}>{describeSheets(row)}</PartLink>,
  sort: (row) => describeSheets(row),
});
