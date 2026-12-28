import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ItemPalletChargeScope } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { formatInteger, formatMoney } from "@/lib/format";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { applyItemPalletChargeMutation, itemPalletChargeCountsAtom, specsKey } from "@/rpc/specs";

const items = (n: number) => `${formatInteger(n)} item${n === 1 ? "" : "s"}`;

/**
 * Gives existing items the saved default pallet price in one go (Trello card 123): only items
 * with no pallet charge, or all items. Shows how many each choice changes before it applies.
 * `unsaved` while the pallet prices on the card have changes not saved yet: the items take the
 * saved default, so it waits for the save.
 */
export function ApplyPalletChargeButton({ unsaved }: { readonly unsaved: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={unsaved}
        title={unsaved ? "Save the pallet prices first" : undefined}
        onClick={() => setOpen(true)}
      >
        <PackageCheckIcon />
        Apply to items
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          {open && <ApplyPalletChargeForm onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ApplyPalletChargeForm({ onDone }: { readonly onDone: () => void }) {
  const id = useId();
  const result = useAtomValue(itemPalletChargeCountsAtom);
  const applyCall = useAtomSet(applyItemPalletChargeMutation, { mode: "promiseExit" });
  const [scope, setScope] = useState<ItemPalletChargeScope>("no_charge");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = AsyncResult.isSuccess(result) ? result.value : null;
  const countError = AsyncResult.isFailure(result) ? "Couldn't count the items" : null;

  const changes =
    counts === null ? 0 : scope === "no_charge" ? counts.noCharge : counts.noCharge + counts.other;
  const price = counts?.price ?? null;
  const pallet = counts?.size ? `${counts.size} pallet` : "pallet";

  const submit = async () => {
    if (price === null || changes === 0) return;
    setPending(true);
    setError(null);
    const exit = await applyCall({
      payload: { scope, price },
      reactivityKeys: [specsKey, quotingSetupKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${items(exit.value.items)} now charge ${formatMoney(exit.value.price)} a pallet`,
      );
      onDone();
    } else {
      setError(describeExit(exit) ?? "Couldn't apply the pallet charge");
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Apply the pallet charge to items</DialogTitle>
        <DialogDescription>
          Gives existing items the default pallet price, so new orders for them charge it. Order
          lines already entered keep their price, invoices stay as they are, and archived items are
          left alone. Each item's History records the change.
        </DialogDescription>
      </DialogHeader>

      {counts === null ? (
        countError === null ? (
          <div className="grid gap-2" role="status" aria-label="Counting items">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : (
          <p className="text-critical-ink text-sm">{countError}</p>
        )
      ) : price === null ? (
        <p className="text-sm">
          The default pallet price has no price. Type one under Pallet prices, save the settings,
          then apply it.
        </p>
      ) : (
        <>
          <p className="text-sm">
            Default: <strong>{formatMoney(price)}</strong> each {pallet}.
          </p>
          <RadioGroup
            aria-label="Which items"
            value={scope}
            onValueChange={(v) => setScope(v as ItemPalletChargeScope)}
            className="gap-3"
          >
            <ScopeChoice
              id={`${id}-none`}
              value="no_charge"
              hint={`${items(counts.noCharge)} with no pallet charge`}
            >
              Only items with no pallet charge
            </ScopeChoice>
            <ScopeChoice
              id={`${id}-all`}
              value="all"
              hint={
                counts.other > 0
                  ? `Also replaces the price on ${items(counts.other)} that are free or charge another price`
                  : "No item is free or charges another price, so this changes the same items"
              }
            >
              All items
            </ScopeChoice>
          </RadioGroup>
          <p className="text-sm" aria-live="polite">
            {changes === 0 ? (
              "No item will change."
            ) : (
              <>
                <strong>{items(changes)}</strong> will change to {formatMoney(price)} a pallet.
              </>
            )}{" "}
            {counts.standard > 0 && (
              <span className="text-muted-foreground">
                {items(counts.standard)} already charge it.
              </span>
            )}
          </p>
        </>
      )}

      {error && <p className="text-critical-ink text-sm">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || price === null || changes === 0}>
          {pending ? "Applying…" : changes > 0 ? `Change ${items(changes)}` : "Apply"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ScopeChoice({
  id,
  value,
  hint,
  children,
}: {
  readonly id: string;
  readonly value: ItemPalletChargeScope;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <Label htmlFor={id} className="grid gap-0.5 font-normal">
        <span>{children}</span>
        <span className="text-muted-foreground text-xs">{hint}</span>
      </Label>
    </div>
  );
}
