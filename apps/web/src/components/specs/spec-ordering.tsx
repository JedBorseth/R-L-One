import { type ItemOrdering, leadTimeText, type SpecDetail } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { OrderingFields } from "@/components/quotes/ordering-fields";
import { formatInteger } from "@/lib/format";
import { startHere } from "@/lib/long-form";
import { inToast } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { salesOrdersKey } from "@/rpc/orders";
import { setSpecOrderingMutation, specsKey } from "@/rpc/specs";
import { NotSet, OwnPanel, OwnPanelButtons } from "./spec-own-panel";

/**
 * How the item is ordered: its minimum, how often and its lead time, from the quote it came from
 * or typed here. Order entry shows them.
 */
export function SpecOrdering({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const [draft, setDraft] = useState<ItemOrdering | null>(null);
  const { run, busy } = useSave(
    setSpecOrderingMutation,
    [specsKey, salesOrdersKey],
    inToast("Couldn't save the ordering"),
  );
  const { ordering } = spec;

  const submit = async (next: ItemOrdering) => {
    if (!(await run({ specNo: spec.specNo, ordering: next }))) return;
    toast.success(`Ordering saved for item ${spec.specNo}`);
    setDraft(null);
  };

  return (
    <OwnPanel
      title="Ordering"
      description="Shown when the item is put on an order"
      edit="Edit ordering"
      onEdit={canEdit && (() => setDraft(ordering))}
      form={
        draft && (
          <form ref={startHere} className="grid gap-3" onSubmit={submits(() => submit(draft))}>
            <OrderingFields value={draft} onChange={setDraft} disabled={busy} />
            <OwnPanelButtons busy={busy} onCancel={() => setDraft(null)} />
          </form>
        )
      }
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Minimum order</dt>
        <dd className="tabular text-right">
          {ordering.minQty === null ? <NotSet /> : `${formatInteger(ordering.minQty)} pcs`}
        </dd>
        <dt className="text-muted-foreground">Lead time</dt>
        <dd className="text-right">
          {ordering.leadTimeDays === null ? <NotSet /> : leadTimeText(ordering.leadTimeDays)}
        </dd>
        <dt className="text-muted-foreground">How often they order</dt>
        <dd className="text-right">{ordering.reorderFrequency || <NotSet />}</dd>
      </dl>
    </OwnPanel>
  );
}
