import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { STAFF_ASKS, type StaffAskKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClockIcon, HandIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import { askKeys, askStaffMutation, staffAskQuery } from "@/rpc/asks";

/** "ZZ Ann", "ZZ Ann and ZZ Bob", "ZZ Ann, ZZ Bob and 3 others". */
const names = (told: ReadonlyArray<string>) => {
  if (told.length <= 2) return told.join(" and ");
  if (told.length === 3) return `${told[0]}, ${told[1]} and ${told[2]}`;
  return `${told[0]}, ${told[1]} and ${told.length - 2} others`;
};

/**
 * For someone whose role can't do a step: who can, and a button that asks them for it
 * (`STAFF_ASKS`). Once asked, it says who was asked, by whom and when, until the work is done.
 * Nothing for someone who can do it. Read-only staff are told who can and get no button.
 */
export function AskStaff({
  kind,
  recordKey,
  says,
  className,
}: {
  readonly kind: StaffAskKind;
  readonly recordKey: string;
  /** What needs somebody else, in front of who can: "Receiving goods". */
  readonly says?: string;
  readonly className?: string;
}) {
  const { can } = useAccess();
  if (can(STAFF_ASKS[kind].permission)) return null;
  return <Asking kind={kind} recordKey={recordKey} says={says} className={className} />;
}

function Asking({
  kind,
  recordKey,
  says,
  className,
}: {
  readonly kind: StaffAskKind;
  readonly recordKey: string;
  readonly says: string | undefined;
  readonly className: string | undefined;
}) {
  const id = useId();
  const rules = STAFF_ASKS[kind];
  const { user } = useAccess();
  const mayAsk = user.permissions.some((p) => !p.endsWith(".view"));
  const result = useAtomValue(staffAskQuery(kind, recordKey));
  const ask = useAtomSet(askStaffMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = AsyncResult.getOrElse(result, () => null);

  const send = async () => {
    const text = note?.trim() ?? "";
    if (rules.noteNeeded && text === "") {
      // The first press opens the box; the next needs something in it.
      setError(note === null ? null : "Say what you need changed.");
      setNote(note ?? "");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await ask({
      payload: { kind, recordKey, ...(text ? { note: text } : {}) },
      reactivityKeys: askKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit) ?? "Couldn't ask. Try again.");
      return;
    }
    setNote(null);
    toast.success(`Asked ${names(exit.value.told)}`);
  };

  return (
    <div
      className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm", className)}
      data-testid={`ask-${kind}`}
    >
      {says !== undefined && (
        <span>
          {says} needs {whoCan(rules.permission)}.
        </span>
      )}
      {waiting !== null ? (
        <span role="status" className="inline-flex items-center gap-1.5">
          <ClockIcon className="size-3.5 shrink-0" aria-hidden />
          Asked {names(waiting.told)} {dateTime(waiting.askedAt)}
          {waiting.askedBy !== (user.name || user.email) && ` (${waiting.askedBy})`}
        </span>
      ) : (
        mayAsk &&
        AsyncResult.isSuccess(result) && (
          <>
            {note !== null && (
              <span className="flex min-w-60 flex-1 items-center gap-2">
                <Label htmlFor={`${id}-note`} className="sr-only">
                  What to change
                </Label>
                <Input
                  id={`${id}-note`}
                  value={note}
                  maxLength={300}
                  placeholder="What to change, such as Net 30"
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    // Not the form it may sit in.
                    e.preventDefault();
                    void send();
                  }}
                />
              </span>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              title={`Tells ${whoCan(rules.permission)}`}
              onClick={() => void send()}
            >
              <HandIcon />
              {note === null ? rules.button : "Send request"}
            </Button>
          </>
        )
      )}
      {error !== null && (
        <span role="alert" className="text-destructive basis-full">
          {error}
        </span>
      )}
    </div>
  );
}
