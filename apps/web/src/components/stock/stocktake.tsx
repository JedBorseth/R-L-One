import { useAtomSet } from "@effect/atom-react";
import { RowId, type StocktakeCount, type StocktakeScope } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { RecordNotFound } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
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
  touch = false,
}: {
  readonly counts: ReadonlyArray<StocktakeCount>;
  readonly canDelete: boolean;
  readonly empty?: string;
  /** Larger delete targets, for the handheld count page. */
  readonly touch?: boolean;
}) {
  const remove = useAtomSet(deleteCountAtom, { mode: "promiseExit" });
  const columns: ReadonlyArray<Column<StocktakeCount>> = [
    { header: "When", cell: (c) => dateTime(c.countedAt) },
    { header: "Part", cell: (c) => c.partNo },
    { header: "Location", cell: (c) => c.locationCode },
    { header: "Quantity", cell: (c) => qty(c.quantity), numeric: true },
    { header: "Scanned", cell: (c) => c.scannedCode || "From list" },
    { header: "By", priority: 2, cell: (c) => c.countedBy ?? "—" },
    ...(canDelete
      ? [
          {
            header: "",
            cell: (c: StocktakeCount) => (
              <ConfirmButton
                variant="ghost"
                size="icon"
                className={touch ? "size-11" : undefined}
                aria-label={`Delete count of ${qty(c.quantity)} × ${c.partNo}`}
                title={`Delete this count of ${qty(c.quantity)} × ${c.partNo}?`}
                description={`Counted at ${c.locationCode} on ${dateTime(c.countedAt)}. The line goes back to its other counts, or to not counted.`}
                confirmLabel="Delete count"
                cancelLabel="Keep it"
                failureMessage={(exit) =>
                  Exit.isFailure(exit) ? mutationErrorMessage(exit.cause) : null
                }
                onConfirm={async () => {
                  const exit = await remove({
                    payload: { id: c.id },
                    reactivityKeys: [stocktakeKey],
                  });
                  if (Exit.isSuccess(exit))
                    toast.success(`Count of ${qty(c.quantity)} × ${c.partNo} deleted`);
                  return exit;
                }}
              >
                <Trash2Icon />
              </ConfirmButton>
            ),
          },
        ]
      : []),
  ];
  return <DataTable rows={counts} columns={columns} rowKey={(c) => c.id} empty={empty} />;
}

export { parseCountRows } from "./count-rows";
