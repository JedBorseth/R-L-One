import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import {
  orderEntrySettingsAtom,
  orderEntrySettingsKey,
  setOrderEntrySettingsMutation,
} from "@/rpc/setup";

/** How a new order is filled in, kept with the system parameters. It saves as it is ticked. */
export function OrderEntrySettingsForm() {
  return (
    <ClientOnly fallback={<Skeleton className="h-6 w-full" />}>
      <LoadedForm />
    </ClientOnly>
  );
}

function LoadedForm() {
  const id = useId();
  const canEdit = useAccess().canCall("setOrderEntrySettings");
  const result = useAtomValue(orderEntrySettingsAtom);
  const save = useAtomSet(setOrderEntrySettingsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  if (AsyncResult.isFailure(result)) {
    return <p className="text-muted-foreground text-sm">The setting couldn't be loaded.</p>;
  }
  if (!AsyncResult.isSuccess(result)) return <Skeleton className="h-6 w-full" />;
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={result.value.sendForBoardDecision}
        disabled={!canEdit || busy}
        onCheckedChange={async (checked) => {
          setBusy(true);
          const exit = await save({
            payload: { sendForBoardDecision: checked === true },
            reactivityKeys: [orderEntrySettingsKey],
          });
          setBusy(false);
          if (Exit.isSuccess(exit)) {
            toast.success("Order entry setting saved");
            return;
          }
          toast.error("Couldn't save the setting", { description: describeExit(exit) });
        }}
      />
      <Label htmlFor={id} className="font-normal">
        Send new jobs for a board decision
      </Label>
    </div>
  );
}
