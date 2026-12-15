import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { linkMyOperatorAtom, operatorAccountKeys } from "@/rpc/floor";
import { operatorsAtom } from "@/rpc/production";
import { Alert, bigButton, FloorDialog } from "./touch";

/** Who is running the machine, for an account that is not linked to an operator yet. */
export function OperatorDialog({
  open,
  onOpenChange,
  onPicked,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPicked: (operator: ReferenceCode) => void;
}) {
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const link = useAtomSet(linkMyOperatorAtom, { mode: "promiseExit" });
  // Off until asked for: on a tablet several people share, the first one to pick a name
  // would otherwise have everybody's work booked to it.
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (operator: ReferenceCode) => {
    setError(null);
    if (mine) {
      setBusy(true);
      const exit = await link({
        payload: { operatorCode: operator.code },
        reactivityKeys: operatorAccountKeys,
      });
      setBusy(false);
      if (Exit.isFailure(exit)) {
        setError(describeFailure(exit));
        return;
      }
    }
    onPicked(operator);
  };

  if (!open) return null;
  return (
    <FloorDialog
      title="Who is running the machine?"
      description="Every timer is booked to an operator."
      onClose={() => onOpenChange(false)}
      className="sm:max-w-3xl"
    >
      <label
        htmlFor="floor-own-account"
        className="bg-muted/60 flex min-h-16 items-center gap-4 rounded-xl px-4 py-3 text-lg"
      >
        <Checkbox
          id="floor-own-account"
          className="size-8 [&_svg]:size-6"
          checked={mine}
          onCheckedChange={(v) => setMine(v === true)}
        />
        I'm signed in with my own account: always use my name
      </label>
      {error && <Alert>{error}</Alert>}
      {operators.length === 0 ? (
        <p className="text-muted-foreground text-base">
          No operators are set up. The office adds them under Setup, Code tables.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {operators.map((o) => (
            <Button
              key={o.code}
              variant="outline"
              disabled={busy}
              className={cn(bigButton, "px-3 whitespace-normal")}
              onClick={() => pick(o)}
            >
              {o.description || o.code}
            </Button>
          ))}
        </div>
      )}
    </FloorDialog>
  );
}
