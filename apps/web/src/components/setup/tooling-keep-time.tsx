import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { MAX_TOOLING_MONTHS, type ToolingSettings } from "@rl-one/domain";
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
import { setToolingSettingsAtom, toolingSettingsAtom, toolingSettingsKey } from "@/rpc/tooling";

/** How long a die or plate is kept after it last ran: what the disposal list lists. */
export function ToolingKeepTimeForm() {
  return (
    <ClientOnly fallback={<Skeleton className="h-16 w-full" />}>
      <LoadedForm />
    </ClientOnly>
  );
}

function LoadedForm() {
  const result = useAtomValue(toolingSettingsAtom);
  if (AsyncResult.isSuccess(result)) return <Form settings={result.value} />;
  if (AsyncResult.isFailure(result)) {
    return <p className="text-muted-foreground text-sm">The setting couldn't be loaded.</p>;
  }
  return <Skeleton className="h-16 w-full" />;
}

function Form({ settings }: { readonly settings: ToolingSettings }) {
  const id = useId();
  const canEdit = useAccess().canCall("setToolingSettings");
  const save = useAtomSet(setToolingSettingsAtom, { mode: "promiseExit" });
  const [typed, setTyped] = useState(String(settings.keepMonths));
  const [busy, setBusy] = useState(false);
  const keepMonths = Number(typed);
  return (
    <form
      noValidate
      aria-label="Keeping dies and plates"
      className="flex flex-wrap items-end gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!Number.isInteger(keepMonths) || keepMonths < 1 || keepMonths > MAX_TOOLING_MONTHS) {
          toast.error(`Enter whole months from 1 to ${MAX_TOOLING_MONTHS}`);
          return;
        }
        setBusy(true);
        const exit = await save({
          payload: { keepMonths },
          reactivityKeys: [toolingSettingsKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) toast.success("Keep time saved");
        else toast.error("Couldn't save the keep time", { description: describeExit(exit) });
      }}
    >
      <div className="grid w-48 gap-1.5">
        <Label htmlFor={id}>Keep after last run (months)</Label>
        <Input
          id={id}
          inputMode="numeric"
          disabled={!canEdit}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </div>
      {canEdit && (
        <Button type="submit" disabled={busy || keepMonths === settings.keepMonths}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save keep time
        </Button>
      )}
    </form>
  );
}
