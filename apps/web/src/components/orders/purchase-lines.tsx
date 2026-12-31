import type { CancelLineBoardPo, LinkedPurchaseLine, PurchaseLineChange } from "@rl-one/domain";
import { InfoIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { countWord } from "@/lib/units";

/**
 * PO lines bought for an order line (quote-to-invoice: changes to back-to-back lines did not
 * reach the PO). The amend and cancel dialogs show them so staff confirm what happens to each
 * PO line in the same action; the server changes nothing on a PO it was not asked to.
 */

const NOTHING: ReadonlyArray<LinkedPurchaseLine> = [];

const label = (line: LinkedPurchaseLine) => `PO ${line.poNo} line ${line.lineNo}`;

const what = (line: LinkedPurchaseLine) =>
  `${formatInteger(line.quantity)} ${line.kind === "board" ? "sheets" : countWord(line.unitCode)} from ${line.supplierName}`;

function Note({ children }: { readonly children: ReactNode }) {
  return (
    <p className="text-muted-foreground flex gap-1.5 text-xs">
      <InfoIcon className="mt-px size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Box({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3">
      <legend className="sr-only">{title}</legend>
      <div className="text-sm font-medium">{title}</div>
      {children}
    </fieldset>
  );
}

interface Choice {
  readonly apply: boolean;
  readonly quantity: string;
}

/**
 * Amending an order line's quantity: each PO line bought for it is offered at its proposed
 * quantity (ticked), or explained when it cannot change. `changes` is what to send as
 * `purchaseLines`; a board line changes only while the job's quantity follows the line.
 */
export function usePurchaseLineChanges(
  lines: ReadonlyArray<LinkedPurchaseLine> | undefined,
  options: { readonly quantityChanged: boolean; readonly jobFollows: boolean },
): {
  readonly element: ReactNode;
  readonly changes: ReadonlyArray<PurchaseLineChange>;
  readonly valid: boolean;
} {
  const id = useId();
  const mayChange = useAccess().can("purchasing.edit");
  const [choices, setChoices] = useState<ReadonlyMap<number, Choice>>(new Map());
  const all = lines ?? NOTHING;
  const changeable = (line: LinkedPurchaseLine) =>
    mayChange &&
    line.locked === null &&
    line.proposedQuantity !== null &&
    (line.kind === "bought_in" || options.jobFollows);
  const choiceOf = (line: LinkedPurchaseLine): Choice =>
    choices.get(line.id) ?? {
      apply: changeable(line) && line.proposedQuantity !== line.quantity,
      quantity: String(line.proposedQuantity ?? line.quantity),
    };
  const applied = options.quantityChanged
    ? all.filter((line) => changeable(line) && choiceOf(line).apply)
    : [];
  const quantityOf = (line: LinkedPurchaseLine) => Number(choiceOf(line).quantity);
  const valid = applied.every((line) => {
    const quantity = quantityOf(line);
    return Number.isFinite(quantity) && quantity > 0;
  });
  const changes = applied
    .filter((line) => quantityOf(line) !== line.quantity)
    .map((line) => ({ id: line.id, quantity: quantityOf(line) }));

  const choose = (line: LinkedPurchaseLine, patch: Partial<Choice>) =>
    setChoices((m) => new Map(m).set(line.id, { ...choiceOf(line), ...patch }));

  const element =
    options.quantityChanged && all.length > 0 ? (
      <Box title="On order for this line">
        {all.map((line) => {
          const choice = choiceOf(line);
          if (!changeable(line)) {
            const why =
              line.locked ??
              (!mayChange
                ? "Changing a PO needs purchasing permission"
                : line.kind === "board" && !options.jobFollows
                  ? "The job's quantity is not changing"
                  : line.note);
            return (
              <Note key={line.id}>
                {label(line)} ({what(line)}) stays as it is. {why}.
              </Note>
            );
          }
          return (
            <div key={line.id} className="flex flex-wrap items-center gap-2.5">
              <Checkbox
                id={`${id}-${line.id}`}
                checked={choice.apply}
                onCheckedChange={(checked) => choose(line, { apply: checked === true })}
              />
              <Label htmlFor={`${id}-${line.id}`} className="font-normal">
                Also change {line.kind === "board" ? "board " : ""}
                {label(line)} ({what(line)}) to
              </Label>
              <Input
                aria-label={`New quantity for ${label(line)}`}
                inputMode="numeric"
                className="h-8 w-24"
                value={choice.quantity}
                disabled={!choice.apply}
                onChange={(e) => choose(line, { quantity: e.target.value })}
              />
            </div>
          );
        })}
      </Box>
    ) : null;
  return { element, changes, valid };
}

/**
 * Cancelling an order line: a PO line its item is bought on is cancelled with it, unless goods
 * came in on it or its PO is locked, when the line can't be cancelled. Board on order for its
 * job is cancelled (ticked) or kept as free stock. `scope` is the order when all its lines go.
 */
export function useCancelPurchases(
  lines: ReadonlyArray<LinkedPurchaseLine> | undefined,
  scope: "line" | "order" = "line",
): {
  readonly element: ReactNode;
  /** Why the line can't be cancelled; null when it can. */
  readonly blocked: string | null;
  readonly boardPo: CancelLineBoardPo | undefined;
  readonly boughtInPo: "cancel" | undefined;
  /** The PO lines the cancel takes with it. */
  readonly cancels: ReadonlyArray<LinkedPurchaseLine>;
} {
  const id = useId();
  const mayChange = useAccess().can("purchasing.edit");
  const [cancelBoard, setCancelBoard] = useState(true);
  const all = lines ?? NOTHING;
  const bought = all.filter((line) => line.kind === "bought_in");
  const board = all.filter((line) => line.kind === "board");
  const boardCancellable = board.filter((line) => line.locked === null);
  const lockedBought = bought.find((line) => line.locked !== null);
  const blocked = lockedBought
    ? `The item is bought in, and ${lockedBought.locked}.`
    : bought.length > 0 && !mayChange
      ? `The item is bought in on ${bought.map(label).join(", ")}. Cancelling it needs purchasing permission: ask purchasing to cancel the PO line.`
      : null;
  const takesBoard = mayChange && cancelBoard && boardCancellable.length > 0;
  const boardPo = board.length === 0 ? undefined : takesBoard ? "cancel" : "keep";

  const element =
    all.length === 0 ? null : (
      <Box title={`On order for this ${scope}`}>
        {bought.map((line) => (
          <Note key={line.id}>
            {line.locked === null
              ? `Bought in on ${label(line)} (${what(line)}): cancelled with the ${scope}.`
              : `Bought in on ${label(line)} (${what(line)}). ${line.locked}.`}
          </Note>
        ))}
        {boardCancellable.length > 0 &&
          (mayChange ? (
            <div className="flex items-center gap-2.5">
              <Checkbox
                id={`${id}-board`}
                checked={cancelBoard}
                onCheckedChange={(checked) => setCancelBoard(checked === true)}
              />
              <Label htmlFor={`${id}-board`} className="font-normal">
                Also cancel board{" "}
                {boardCancellable.map((line) => `${label(line)} (${what(line)})`).join(", ")}
              </Label>
            </div>
          ) : (
            <Note>
              Board on {boardCancellable.map(label).join(", ")} stays on order and comes in as free
              stock. Cancelling it needs purchasing permission.
            </Note>
          ))}
        {board
          .filter((line) => line.locked !== null)
          .map((line) => (
            <Note key={line.id}>
              Board on {label(line)} ({what(line)}) comes in as free stock. {line.locked}.
            </Note>
          ))}
      </Box>
    );
  return {
    element,
    blocked,
    boardPo,
    boughtInPo: bought.length > 0 ? "cancel" : undefined,
    cancels: [...(blocked === null ? bought : []), ...(takesBoard ? boardCancellable : [])],
  };
}
