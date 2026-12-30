import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CommissionSettings } from "@rl-one/domain";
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
import {
  commissionSettingsAtom,
  commissionSettingsKey,
  setCommissionSettingsMutation,
} from "@/rpc/finance";

/** The words that leave a charge out of the commission base on Sales by rep. */
export function CommissionSettingsForm() {
  return (
    <ClientOnly fallback={<Skeleton className="h-16 w-full" />}>
      <LoadedForm />
    </ClientOnly>
  );
}

function LoadedForm() {
  const result = useAtomValue(commissionSettingsAtom);
  if (AsyncResult.isSuccess(result)) return <Form settings={result.value} />;
  if (AsyncResult.isFailure(result)) {
    return <p className="text-muted-foreground text-sm">The words couldn't be loaded.</p>;
  }
  return <Skeleton className="h-16 w-full" />;
}

const wordsOf = (text: string) =>
  text
    .split(",")
    .map((word) => word.trim())
    .filter((word) => word !== "");

function Form({ settings }: { readonly settings: CommissionSettings }) {
  const id = useId();
  const canEdit = useAccess().canCall("setCommissionSettings");
  const save = useAtomSet(setCommissionSettingsMutation, { mode: "promiseExit" });
  const saved = settings.excludedWords.join(", ");
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  return (
    <form
      aria-label="Commission"
      className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const exit = await save({
          payload: { excludedWords: wordsOf(text) },
          reactivityKeys: [commissionSettingsKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) {
          setText(exit.value.excludedWords.join(", "));
          toast.success("Commission words saved");
          return;
        }
        toast.error("Couldn't save the words", { description: describeExit(exit) });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Charges that earn no commission</Label>
        <Input id={id} disabled={!canEdit} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {canEdit && (
        <div>
          <Button type="submit" disabled={busy || text === saved}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save words
          </Button>
        </div>
      )}
    </form>
  );
}
