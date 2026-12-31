import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { OrderItem } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Trash2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef } from "react";
import { AskStaff } from "@/components/asks/ask-staff";
import { SpecLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { orderItemsQuery } from "@/rpc/order-entry";
import { CELL, CELL_FIELD, Labelled } from "./line-card";
import type { EntryLines, WaitingLine } from "./use-entry-lines";

/** How often a line looks for its item: Add lines holds live updates while something is typed. */
const LOOK_MS = 15_000;

/**
 * A line whose item is not approved yet, for someone who can't approve it: its quantity and due
 * date are kept, "Ask for approval" tells those who can, and it becomes an ordinary line as soon
 * as the item is approved.
 */
export function WaitingLineRow({
  entry,
  line,
  number,
  customerCode,
  orderNo,
  columns,
  onReady,
}: {
  readonly entry: EntryLines;
  readonly line: WaitingLine;
  readonly number: number;
  readonly customerCode: string;
  readonly orderNo: number | undefined;
  /** `lineColumns` of the order's currency. */
  readonly columns: string;
  readonly onReady: (item: OrderItem) => void;
}) {
  const id = useId();
  const query = orderItemsQuery({
    customerCode,
    specNo: line.specNo,
    ...(orderNo === undefined ? {} : { orderNo }),
  });
  const result = useAtomValue(query);
  const look = useAtomRefresh(query);
  useEffect(() => {
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [look]);
  const item = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  const done = useRef(false);
  const ready = useEffectEvent(onReady);
  useEffect(() => {
    if (item === undefined || done.current) return;
    done.current = true;
    ready(item);
  }, [item]);
  return (
    <section
      aria-label={`Line ${number}, waiting for approval`}
      className={`bg-warning-soft/40 grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-(--panel-p) py-2 lg:gap-0 lg:p-0 ${columns}`}
    >
      <span className={cn(CELL, "text-muted-foreground text-xs font-medium tabular")}>
        {number}
      </span>
      <div className={cn(CELL, "min-w-0 gap-2")}>
        <SpecLink specNo={line.specNo}>{line.number}</SpecLink>
        <span className="truncate text-sm">{line.description}</span>
      </div>
      <div className="order-last col-span-full grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4 lg:contents">
        <Labelled
          label="Quantity"
          labelClassName="lg:sr-only"
          id={`${id}-qty`}
          className={CELL_FIELD}
        >
          <Input
            id={`${id}-qty`}
            inputMode="numeric"
            autoComplete="off"
            className="tabular"
            value={line.quantity}
            onChange={(e) => entry.updateWaiting(line.key, { quantity: e.target.value })}
          />
        </Labelled>
        <Labelled
          label="Due date"
          labelClassName="lg:sr-only"
          id={`${id}-due`}
          className={CELL_FIELD}
        >
          <Input
            id={`${id}-due`}
            type="date"
            value={line.dueOn ?? entry.proposedDue}
            onChange={(e) => entry.updateWaiting(line.key, { dueOn: e.target.value })}
          />
        </Labelled>
        <span className={cn(CELL, "text-muted-foreground hidden text-sm lg:flex")}>—</span>
        <span className={cn(CELL, "text-muted-foreground hidden justify-end text-sm lg:flex")}>
          —
        </span>
        <span className={cn(CELL, "hidden lg:flex")} />
      </div>
      <div className={cn(CELL, "-mr-1.5 lg:mr-0 lg:justify-end lg:px-0.5")}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-(--control-h)"
          aria-label={`Remove line ${number}`}
          title="Remove line"
          onClick={() => entry.removeWaiting(line.key)}
        >
          <Trash2Icon />
        </Button>
      </div>
      <AskStaff
        kind="approveItem"
        recordKey={line.specNo}
        says="Not approved yet, so it can't be ordered. Approving it"
        className="text-warning-ink order-last col-span-full lg:col-[2/-1] lg:px-1.5 lg:py-1.5"
      />
    </section>
  );
}
