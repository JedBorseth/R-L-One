import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceIncrease } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeExit } from "@/lib/errors";
import { formatInteger, todayIso } from "@/lib/format";
import {
  applyPriceIncreaseMutation,
  deletePriceIncreaseMutation,
  priceBooksForIncreasesAtom,
  priceChangeKeys,
  priceIncreaseImpactAtom,
  priceIncreasesKey,
  undoPriceIncreaseMutation,
} from "@/rpc/price-increases";
import {
  applyLabel,
  differs,
  limitsText,
  longDate,
  pctText,
  roundingOptions,
} from "./increase-meta";

/** Dated after today: the book keeps its prices until then. */
const ahead = (increase: PriceIncrease) => increase.effectiveDate > todayIso();

export type IncreaseAction = "apply" | "undo" | "delete";

/**
 * Confirms applying, undoing or deleting an increase, stating exactly what changes.
 */
export function IncreaseActionDialog({
  increase,
  action,
  onClose,
  onDone,
}: {
  readonly increase: PriceIncrease;
  readonly action: IncreaseAction | null;
  readonly onClose: () => void;
  readonly onDone?: ((action: IncreaseAction) => void) | undefined;
}) {
  const apply = useAtomSet(applyPriceIncreaseMutation, { mode: "promiseExit" });
  const undo = useAtomSet(undoPriceIncreaseMutation, { mode: "promiseExit" });
  const remove = useAtomSet(deletePriceIncreaseMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (action === null) return;
    setBusy(true);
    setError(null);
    const payload = { id: increase.id };
    const exit: Exit.Exit<unknown, unknown> =
      action === "apply"
        ? await apply({
            payload,
            reactivityKeys: priceChangeKeys(increase),
          })
        : action === "undo"
          ? await undo({
              payload,
              reactivityKeys: priceChangeKeys(increase),
            })
          : await remove({ payload, reactivityKeys: [priceIncreasesKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        action === "apply"
          ? increase.recordOnly
            ? "Increase recorded"
            : increase.kind === "customer"
              ? `Price increase approved; it takes effect ${longDate(increase.effectiveDate)}`
              : ahead(increase)
                ? `Price increase set; the book changes ${longDate(increase.effectiveDate)}`
                : "Price increase applied"
          : action === "undo"
            ? "Price increase undone; it is a draft again"
            : "Draft deleted",
      );
      onClose();
      onDone?.(action);
    } else {
      setError(describeExit(exit));
    }
  };

  const title =
    action === "apply"
      ? increase.recordOnly
        ? `Record "${increase.name}"?`
        : increase.kind === "customer"
          ? `Approve "${increase.name}"?`
          : `Apply "${increase.name}"?`
      : action === "undo"
        ? `Undo "${increase.name}"?`
        : `Delete "${increase.name}"?`;

  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {action === "delete"
              ? "The draft is removed. No prices change."
              : "Read what this changes before you confirm."}
          </DialogDescription>
        </DialogHeader>
        {action === "apply" && increase.kind === "supplier" && (
          <SupplierApplyText increase={increase} />
        )}
        {action === "apply" && increase.kind === "customer" && (
          <CustomerApplyText increase={increase} />
        )}
        {action === "undo" && <UndoText increase={increase} />}
        {error && <p className="text-critical-ink text-sm">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={action === "delete" ? "destructive" : "default"}
            onClick={confirm}
            disabled={busy}
          >
            {busy
              ? "Working…"
              : action === "apply"
                ? applyLabel(increase)
                : action === "undo"
                  ? "Undo increase"
                  : "Delete draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function List({ items }: { readonly items: ReadonlyArray<string> }) {
  return (
    <ul className="text-foreground list-disc space-y-1.5 pl-5 text-sm">
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

function SupplierApplyText({ increase }: { readonly increase: PriceIncrease }) {
  const books = useAtomValue(priceBooksForIncreasesAtom);
  const book = AsyncResult.isSuccess(books)
    ? books.value.find((b) => b.code === increase.bookCode)
    : undefined;
  const name = book?.name ?? increase.bookCode ?? "the book";
  const pct = pctText(increase.defaultPct);
  if (increase.recordOnly) {
    return (
      <List
        items={[
          `Records a ${pct} increase from ${name}, effective ${longDate(increase.effectiveDate)}, that the price list already includes.`,
          "No price changes. The increase counts in the board cost of customer increases' impact check.",
        ]}
      />
    );
  }
  const rounding = roundingOptions.find((o) => o.value === increase.rounding);
  const graded = increase.gradeIds.length;
  return (
    <List
      items={[
        graded > 0
          ? `The prices of ${formatInteger(graded)} ${graded === 1 ? "grade" : "grades"} in ${name} go up ${pct}. Adders, small-sheet adders and the other grades stay as they are.`
          : `Every grade price, $/MSF adder and small-sheet adder in ${name} goes up ${pct}.`,
        ...(increase.rounding === "none"
          ? []
          : [`The new grade prices are rounded ${rounding?.label.toLowerCase() ?? ""}.`]),
        increase.includeSetup
          ? `Set-up charges go up ${pct} too.`
          : "Set-up charges stay as they are.",
        "Percentage surcharges stay as they are.",
        ahead(increase)
          ? `The book keeps its prices until ${longDate(increase.effectiveDate)}. Quotes price from the new list from that day; saved quotes keep their prices.`
          : `The book's effective date becomes ${longDate(increase.effectiveDate)}. New quotes and recalculations price from the new list right away; saved quotes keep their prices.`,
        "The previous prices are kept in the book's history, so you can undo it until the book is changed again.",
      ]}
    />
  );
}

function CustomerApplyText({ increase }: { readonly increase: PriceIncrease }) {
  const impact = useAtomValue(priceIncreaseImpactAtom(increase.id));
  const specs = AsyncResult.isSuccess(impact)
    ? impact.value.rows.reduce((t, r) => t + (r.pct !== 0 ? r.specCount : 0), 0)
    : null;
  const covered = increase.customers.filter((c) => c.pct !== 0);
  const exceptions = increase.customers.filter((c) => differs(c.pct, increase.defaultPct));
  if (increase.recordOnly) {
    return (
      <List
        items={[
          `Records a ${pctText(increase.defaultPct)} increase for ${formatInteger(covered.length)} ${covered.length === 1 ? "customer" : "customers"} (${formatInteger(exceptions.length)} at a different %), effective ${longDate(increase.effectiveDate)}, that their prices already include.`,
          "No price changes and no letters.",
          "It counts in the increases since a quote and since an item's last order, so a reorder shows the last price raised by it.",
        ]}
      />
    );
  }
  return (
    <List
      items={[
        `Raises the selling prices of ${formatInteger(covered.length)} ${covered.length === 1 ? "customer" : "customers"}: ${pctText(increase.defaultPct)} by default, ${formatInteger(exceptions.length)} at a different %.`,
        `Sets the new quantity-break prices of each of their ${limitsText(increase) ? `items that are ${limitsText(increase)}${increase.specStatus === "current" ? " (live or approved)" : ""}` : "live or approved items"}${specs === null ? "" : ` (${formatInteger(specs)} items)`}, and ${limitsText(increase) ? "the price bands of those items" : "their customer price bands"}. Prices are rounded per the unit each item is priced in (each, per 1,000), to 3 decimals under $10, else to the cent, and lots to the cent; markups follow the cost on file.`,
        ...(increase.specStatus === "pending"
          ? []
          : [
              "A newer version of an item that is still being worked on goes up too, where its price is still the one on sale. A price already changed on it stays.",
            ]),
        `Takes effect ${longDate(increase.effectiveDate)}, by the day goods ship: what ships before then bills the old prices, what ships on or after it the new ones, whenever the order was entered.`,
        "Open orders entered before then are listed on this increase, to raise or to keep at the old price as an exception. A price typed on an order only goes up if you raise it there.",
        "Quotes and invoices are not changed.",
        "Every changed price is kept, so you can undo it as long as none of those prices has changed since.",
      ]}
    />
  );
}

function UndoText({ increase }: { readonly increase: PriceIncrease }) {
  if (increase.kind === "supplier" || increase.recordOnly) {
    return (
      <List
        items={
          increase.recordOnly
            ? ["The record goes back to a draft. No price changes."]
            : increase.bookPending
              ? [
                  "The price book has not changed yet, and now it won't.",
                  "The increase goes back to a draft.",
                ]
              : [
                  "The price book goes back to exactly the prices and effective date it had before this increase.",
                  "Refused if the book has been changed since; restore an earlier version from its history instead.",
                  "The increase goes back to a draft.",
                ]
        }
      />
    );
  }
  return (
    <List
      items={[
        "Every item break price, markup and customer price band it raised goes back to what it was.",
        "Open order lines entered before it and raised to it go back to their old price. What they already shipped stays billed as it was.",
        "Refused if any of those prices has changed since (a later increase, a price edit, or a new item version from a won quote).",
        "The increase goes back to a draft.",
      ]}
    />
  );
}
