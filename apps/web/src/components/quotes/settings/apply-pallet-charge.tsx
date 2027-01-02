import { useAtomValue } from "@effect/atom-react";
import type { ItemPalletChargeScope } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { formatInteger, formatMoney } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { applyItemPalletChargeMutation, itemPalletChargeCountsAtom, specsKey } from "@/rpc/specs";

const items = (n: number) => `${formatInteger(n)} item${n === 1 ? "" : "s"}`;

/** `unsaved`: the items take the saved default, so it waits for the card to be saved. */
export function ApplyPalletChargeButton({ unsaved }: { readonly unsaved: boolean }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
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
      <DialogFor on={open || null} onClose={close} className="sm:max-w-lg">
        {() => <ApplyPalletChargeForm onDone={close} />}
      </DialogFor>
    </>
  );
}

function ApplyPalletChargeForm({ onDone }: { readonly onDone: () => void }) {
  const id = useId();
  const result = useAtomValue(itemPalletChargeCountsAtom);
  const apply = useSave(
    applyItemPalletChargeMutation,
    [specsKey, quotingSetupKey],
    (exit) => describeExit(exit) ?? "Couldn't apply the pallet charge",
  );
  const [scope, setScope] = useState<ItemPalletChargeScope>("no_charge");
  const counts = AsyncResult.isSuccess(result) ? result.value : null;

  const changes =
    counts === null ? 0 : scope === "no_charge" ? counts.noCharge : counts.noCharge + counts.other;
  const price = counts?.price ?? null;
  const pallet = counts?.size ? `${counts.size} pallet` : "pallet";

  const submit = async () => {
    if (price === null || changes === 0) return;
    const applied = await apply.run({ scope, price });
    if (!applied) return;
    const { items: count, price: each } = applied.value;
    toast.success(`${items(count)} now charge ${formatMoney(each)} a pallet`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(submit)}>
      <DialogHead title="Apply the pallet charge to items">
        Gives existing items the default pallet price, so new orders for them charge it. Order lines
        already entered keep their price, invoices stay as they are, and archived items are left
        alone. Each item's History records the change.
      </DialogHead>

      {counts === null ? (
        AsyncResult.isFailure(result) ? (
          <p className="text-critical-ink text-sm">Couldn't count the items</p>
        ) : (
          <div className="grid gap-2" role="status" aria-label="Counting items">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-5 w-2/3" />
          </div>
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

      {apply.error && <p className="text-critical-ink text-sm">{apply.error}</p>}
      <DialogButtons
        quiet
        onCancel={onDone}
        locked={apply.busy}
        save={apply.busy ? "Applying…" : changes > 0 ? `Change ${items(changes)}` : "Apply"}
        disabled={apply.busy || price === null || changes === 0}
      />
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
