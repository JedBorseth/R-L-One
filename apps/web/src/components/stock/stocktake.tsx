import { useAtomSet } from "@effect/atom-react";
import {
  type Code,
  RowId,
  type StocktakeCount,
  type StocktakeImportRow,
  type StocktakeScope,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { RecordNotFound } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { dateTime, qty } from "@/lib/format";
import { deleteCountAtom, stocktakeKey } from "@/rpc/stocktakes";
import { mutationErrorMessage } from "./rpc-errors";

/** What a stocktake counts, in words. */
const isRowId = Schema.is(RowId);

/** The stocktake id in a URL, or null when it can't be one ("abc", "0", "1.5"). */
export const parseStocktakeId = (param: string): number | null => {
  const id = Number(param);
  return /^\d+$/.test(param) && isRowId(id) ? id : null;
};

/** A stocktake URL whose id names no stocktake. */
export function StocktakeNotFound({ id }: { readonly id: string }) {
  return (
    <RecordNotFound
      kind="Stocktake"
      id={id}
      back={{ to: "/stock/stocktakes", label: "All stocktakes" }}
    />
  );
}

export const scopeLabels: Record<StocktakeScope, string> = {
  all: "Everything",
  finished: "Finished parts",
  material: "Material",
};

/** Counts, newest first; a mistaken one is deleted while counting. */
export function CountsTable({
  counts,
  canDelete,
  empty = "No counts yet.",
}: {
  readonly counts: ReadonlyArray<StocktakeCount>;
  readonly canDelete: boolean;
  readonly empty?: string;
}) {
  const remove = useAtomSet(deleteCountAtom, { mode: "promiseExit" });
  const columns: ReadonlyArray<Column<StocktakeCount>> = [
    { header: "When", cell: (c) => dateTime(c.countedAt) },
    { header: "Part", cell: (c) => c.partNo },
    { header: "Location", cell: (c) => c.locationCode },
    { header: "Quantity", cell: (c) => qty(c.quantity), numeric: true },
    { header: "Scanned", cell: (c) => c.scannedCode || "From list" },
    { header: "By", cell: (c) => c.countedBy ?? "—" },
    ...(canDelete
      ? [
          {
            header: "",
            cell: (c: StocktakeCount) => (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete count of ${qty(c.quantity)} × ${c.partNo}`}
                onClick={async () => {
                  const exit = await remove({
                    payload: { id: c.id },
                    reactivityKeys: [stocktakeKey],
                  });
                  if (Exit.isSuccess(exit))
                    toast.success(`Count of ${qty(c.quantity)} × ${c.partNo} deleted`);
                  else toast.error(mutationErrorMessage(exit.cause));
                }}
              >
                <Trash2Icon />
              </Button>
            ),
          },
        ]
      : []),
  ];
  return <DataTable rows={counts} columns={columns} rowKey={(c) => c.id} empty={empty} />;
}

/**
 * Rows of "code,quantity[,location]" (comma, tab or semicolon separated), e.g. from a
 * scanner that stores counts and exports them. A header row is skipped.
 */
export const parseCountRows = (input: string): ReadonlyArray<StocktakeImportRow> =>
  input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .flatMap((line) => {
      const [code = "", quantity = "", location = ""] = line
        .split(/[,\t;]/)
        .map((cell) => cell.trim().replace(/^"|"$/g, ""));
      const value = Number(quantity);
      if (code === "" || quantity === "" || !Number.isFinite(value) || value < 0) return [];
      return [
        {
          code,
          quantity: value,
          ...(location ? { locationCode: location as typeof Code.Type } : {}),
        },
      ];
    });
