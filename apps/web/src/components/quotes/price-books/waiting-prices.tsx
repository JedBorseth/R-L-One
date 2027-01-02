import { useAtomValue } from "@effect/atom-react";
import type { ScheduledPriceBook } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import {
  cancelScheduledPriceBookAtom,
  priceBookKeys,
  scheduledPriceBooksAtom,
} from "@/rpc/price-books";

const SaveDialog = openedLater(() => import("./dialogs").then((m) => m.SaveDialog));

export function WaitingPrices({
  code,
  readOnly,
  openDisabled,
  onOpen,
}: {
  readonly code: string;
  readonly readOnly: boolean;
  readonly openDisabled: boolean;
  readonly onOpen: (prices: ScheduledPriceBook) => void;
}) {
  const result = useAtomValue(scheduledPriceBooksAtom);
  const cancel = useSave(
    cancelScheduledPriceBookAtom,
    priceBookKeys(code),
    toastRefusal("Couldn't remove them"),
  );
  const [removing, setRemoving] = useState<ScheduledPriceBook | null>(null);
  if (AsyncResult.isFailure(result)) {
    return (
      <Panel title="Prices waiting for their date">
        <p className="text-critical-ink text-sm">
          Couldn't load them. Reload the page before you change these prices.
        </p>
      </Panel>
    );
  }
  const rows = AsyncResult.isSuccess(result) ? result.value.filter((w) => w.bookCode === code) : [];
  if (rows.length === 0) return null;
  const remove = async () => {
    if (removing === null || !(await cancel.run({ id: removing.id }))) return;
    toast.success(`Removed the ${formatDate(removing.effectiveDate)} prices`);
    setRemoving(null);
  };
  return (
    <Panel
      title="Prices waiting for their date"
      description="Quotes use them from that day. Nobody has to do anything on the day."
    >
      <DataTable
        label="Prices waiting for their date"
        rows={rows}
        rowKey={(w) => w.id}
        columns={[
          { header: "Starts", cell: (w) => formatDate(w.effectiveDate) },
          { header: "Grades", cell: (w) => w.body.grades.length, numeric: true },
          { header: "Currency", cell: (w) => w.currency, priority: 2 },
          {
            header: "Reason",
            cell: (w) => <OneLine fill>{w.reason}</OneLine>,
            className: fillColumn,
          },
          { header: "By", cell: (w) => w.createdBy ?? "—", priority: 2 },
          {
            header: "",
            className: "text-right",
            cell: (w) => (
              <span className="inline-flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={openDisabled}
                  title={openDisabled ? "Save or discard your changes first" : undefined}
                  onClick={() => onOpen(w)}
                >
                  {readOnly ? "Open" : "Open and edit"}
                </Button>
                {!readOnly && (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(w)}>
                    Remove
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
      <SaveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove the prices for ${removing ? formatDate(removing.effectiveDate) : ""}?`}
        description="The book keeps the prices it has now. The waiting prices are not kept."
        confirm="Remove"
        saving={cancel.busy}
        onSave={remove}
      />
    </Panel>
  );
}
