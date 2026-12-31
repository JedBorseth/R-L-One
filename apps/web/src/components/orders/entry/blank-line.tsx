import type { OrderItem } from "@rl-one/domain";
import { Trash2Icon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ItemBox } from "./item-picker";
import { CELL, CELL_FIELD, Labelled } from "./line-card";
import type { WaitingItem } from "./new-items";
import type { EntryLines, PendingItem } from "./use-entry-lines";

/**
 * The empty line at the foot of the lines, ready to type: its item, quantity and due date, in any
 * order. Picking the item makes it a line of the order (`LineCard`), which is priced.
 */
export function BlankLineRow({
  entry,
  number,
  customerCode,
  orderNo,
  taken,
  focus,
  columns,
  onPick,
  onWait,
  onSetUp,
}: {
  readonly entry: EntryLines;
  readonly number: number;
  readonly customerCode: string;
  readonly orderNo: number | undefined;
  readonly taken: ReadonlySet<string>;
  /** Counts the presses of "Add line" (`ItemBox`). */
  readonly focus: number;
  /** `lineColumns` of the order's currency. */
  readonly columns: string;
  readonly onPick: (item: OrderItem) => void;
  /** An item not approved yet was picked, by someone who can't approve it. */
  readonly onWait: (item: PendingItem) => void;
  /** The same, by someone who can: set it up, to go on the order once it is approved. */
  readonly onSetUp: (item: WaitingItem) => void;
}) {
  const id = useId();
  const { blank, blankProblem: problem } = entry;
  if (blank === null) return null;
  return (
    <section
      aria-label="New line"
      className={cn(
        `grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-(--panel-p) py-2 lg:gap-0 lg:p-0 ${columns}`,
        problem && "bg-destructive/5",
      )}
    >
      <span className={cn(CELL, "text-muted-foreground text-xs font-medium tabular")}>
        {number}
      </span>
      <div className={cn(CELL_FIELD, "min-w-0")}>
        <ItemBox
          customerCode={customerCode}
          orderNo={orderNo}
          taken={taken}
          focus={focus}
          invalid={problem !== null}
          onPick={onPick}
          onWait={onWait}
          onSetUp={onSetUp}
        />
      </div>
      <div className="order-last col-span-full grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4 lg:contents">
        <Labelled
          label="Quantity"
          labelClassName="lg:sr-only"
          id={`${id}-qty`}
          className={CELL_FIELD}
        >
          <Input
            reads="quantity"
            id={`${id}-qty`}
            inputMode="numeric"
            autoComplete="off"
            className="tabular"
            value={blank.quantity}
            onChange={(e) => entry.updateBlank({ quantity: e.target.value })}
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
            value={blank.dueOn ?? entry.proposedDue}
            onChange={(e) => entry.updateBlank({ dueOn: e.target.value })}
          />
        </Labelled>
        <Labelled
          label="Price"
          labelClassName="lg:sr-only"
          id={`${id}-price`}
          className={CELL_FIELD}
        >
          <Input
            reads="text"
            id={`${id}-price`}
            disabled
            title="Fills in once the line has an item"
          />
        </Labelled>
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
          aria-label="Remove the empty line"
          title="Remove line"
          onClick={entry.removeBlank}
        >
          <Trash2Icon />
        </Button>
      </div>
      {problem && (
        <p
          role="alert"
          className="text-destructive order-last col-span-full text-sm lg:col-[2/-1] lg:px-1.5 lg:py-1.5"
        >
          {problem}
        </p>
      )}
    </section>
  );
}
