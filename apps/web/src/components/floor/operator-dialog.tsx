import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { linkMyOperatorAtom, operatorAccountKeys } from "@/rpc/floor";
import { operatorsAtom } from "@/rpc/production";
import { Alert } from "./touch";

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-2xl">Who is running the machine?</DialogTitle>
          <DialogDescription className="text-base">
            Every timer is booked to an operator.
          </DialogDescription>
        </DialogHeader>
        <label
          htmlFor="floor-own-account"
          className="bg-muted/60 flex min-h-14 items-center gap-4 rounded-xl px-4 py-3 text-base"
        >
          <Checkbox
            id="floor-own-account"
            className="size-7 [&_svg]:size-5"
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
                className="h-16 rounded-xl text-lg whitespace-normal"
                onClick={() => pick(o)}
              >
                {o.description || o.code}
              </Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
