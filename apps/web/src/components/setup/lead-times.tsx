import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type LeadTimes, MAX_LEAD_DAYS } from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { leadTimesAtom, leadTimesKey, setLeadTimesMutation } from "@/rpc/setup";

/**
 * Lead times (OrderlineBOX PCKs014), kept with the system parameters: days added to the order
 * date to propose a new sales order line's due date (0: the order date), and to today for a
 * purchase order line's when none is given (0 proposes nothing).
 */
export function LeadTimesForm() {
  return (
    <ClientOnly fallback={<Skeleton className="h-16 w-full" />}>
      <LoadedForm />
    </ClientOnly>
  );
}

function LoadedForm() {
  const result = useAtomValue(leadTimesAtom);
  if (AsyncResult.isSuccess(result)) return <Form leadTimes={result.value} />;
  if (AsyncResult.isFailure(result)) {
    return <p className="text-muted-foreground text-sm">The lead times couldn't be loaded.</p>;
  }
  return <Skeleton className="h-16 w-full" />;
}

const parseDays = (value: string) => {
  const n = Number(value);
  return value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= MAX_LEAD_DAYS ? n : null;
};

function Form({ leadTimes }: { readonly leadTimes: LeadTimes }) {
  const id = useId();
  const canEdit = useAccess().canCall("setLeadTimes");
  const save = useAtomSet(setLeadTimesMutation, { mode: "promiseExit" });
  const [sales, setSales] = useState(String(leadTimes.salesDays));
  const [purchase, setPurchase] = useState(String(leadTimes.purchaseDays));
  const [busy, setBusy] = useState(false);
  const salesDays = parseDays(sales);
  const purchaseDays = parseDays(purchase);
  const changed = salesDays !== leadTimes.salesDays || purchaseDays !== leadTimes.purchaseDays;
  return (
    <form
      aria-label="Lead times"
      className="grid gap-4 sm:grid-cols-[12rem_12rem_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        if (salesDays === null || purchaseDays === null) {
          toast.error(`Enter whole days from 0 to ${MAX_LEAD_DAYS}`);
          return;
        }
        setBusy(true);
        const exit = await save({
          payload: { salesDays, purchaseDays },
          reactivityKeys: [leadTimesKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) {
          toast.success("Lead times saved");
          return;
        }
        toast.error("Couldn't save the lead times", { description: describeExit(exit) });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-sales`}>Sales lead time (days)</Label>
        <Input
          id={`${id}-sales`}
          inputMode="numeric"
          disabled={!canEdit}
          value={sales}
          onChange={(e) => setSales(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-purchase`}>Purchase lead time (days)</Label>
        <Input
          id={`${id}-purchase`}
          inputMode="numeric"
          disabled={!canEdit}
          value={purchase}
          onChange={(e) => setPurchase(e.target.value)}
        />
      </div>
      {canEdit && (
        <div>
          <Button type="submit" disabled={busy || !changed}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save lead times
          </Button>
        </div>
      )}
    </form>
  );
}
