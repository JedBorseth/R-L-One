import { useAtomSet } from "@effect/atom-react";
import { type ItemOrdering, leadTimeText, type SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { OrderingFields } from "@/components/quotes/ordering-fields";
import { Button } from "@/components/ui/button";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { startHere } from "@/lib/long-form";
import { salesOrdersKey } from "@/rpc/orders";
import { setSpecOrderingMutation, specsKey } from "@/rpc/specs";

/**
 * How the item is ordered: its minimum, how often and its lead time, from the quote it came from
 * or typed here. They belong to the item, so every version has them. Order entry shows them.
 */
export function SpecOrdering({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const [draft, setDraft] = useState<ItemOrdering | null>(null);
  const [pending, setPending] = useState(false);
  const save = useAtomSet(setSpecOrderingMutation, { mode: "promiseExit" });
  const { ordering } = spec;
  const none = <span className="text-muted-foreground">Not set</span>;

  const submit = async (next: ItemOrdering) => {
    setPending(true);
    const exit = await save({
      payload: { specNo: spec.specNo, ordering: next },
      reactivityKeys: [specsKey, salesOrdersKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Ordering saved for item ${spec.specNo}`);
      setDraft(null);
      return;
    }
    toast.error("Couldn't save the ordering", { description: describeExit(exit) });
  };

  return (
    <Panel
      title="Ordering"
      description="Shown when the item is put on an order"
      action={
        canEdit &&
        draft === null && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDraft(ordering)}
            aria-label="Edit ordering"
          >
            <PencilIcon />
            Edit
          </Button>
        )
      }
    >
      {draft === null ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Minimum order</dt>
          <dd className="tabular text-right">
            {ordering.minQty === null ? none : `${formatInteger(ordering.minQty)} pcs`}
          </dd>
          <dt className="text-muted-foreground">Lead time</dt>
          <dd className="text-right">
            {ordering.leadTimeDays === null ? none : leadTimeText(ordering.leadTimeDays)}
          </dd>
          <dt className="text-muted-foreground">How often they order</dt>
          <dd className="text-right">{ordering.reorderFrequency || none}</dd>
        </dl>
      ) : (
        <form
          ref={startHere}
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(draft);
          }}
        >
          <OrderingFields value={draft} onChange={setDraft} disabled={pending} />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDraft(null)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
