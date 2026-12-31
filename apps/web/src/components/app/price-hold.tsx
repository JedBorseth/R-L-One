import type { PriceHold } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { HandCoinsIcon } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";

/** On a record held for a price dispute: why, since when and by whom, and how to clear it. */
export function PriceHoldNotice({
  hold,
  children,
  action,
}: {
  readonly hold: PriceHold;
  /** What it stops. */
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div
      role="note"
      aria-label="Price hold"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <HandCoinsIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p>
          <strong className="font-semibold">On hold for a price dispute</strong>
          {hold.reason && <>: {hold.reason}</>}
        </p>
        <p className="text-xs">
          Held by {hold.heldBy ?? "someone"} on {endOn(dateTime(hold.heldAt))} {children}
        </p>
      </div>
      {action}
    </div>
  );
}

/** Clears a hold; nothing to confirm, and it can be put back on. */
export function ClearHoldButton<A, E>({
  clear,
}: {
  readonly clear: () => Promise<Exit.Exit<A, E>>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const exit = await clear();
        setPending(false);
        if (Exit.isSuccess(exit)) toast.success("Price hold cleared");
        else toast.error("Couldn't clear the hold", { description: describeExit(exit) });
      }}
    >
      {pending ? "Clearing…" : "Clear hold"}
    </Button>
  );
}

/** Asks what is in dispute, then holds the record. */
export function PriceHoldDialog<A, E>({
  title,
  children,
  open,
  onOpenChange,
  hold,
}: {
  readonly title: string;
  /** What the hold does. */
  readonly children: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly hold: (reason: string) => Promise<Exit.Exit<A, E>>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{children}</DialogDescription>
        </DialogHeader>
        {open && <HoldForm hold={hold} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function HoldForm<A, E>({
  hold,
  onDone,
}: {
  readonly hold: (reason: string) => Promise<Exit.Exit<A, E>>;
  readonly onDone: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const save = async () => {
    setPending(true);
    const exit = await hold(reason.trim());
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success("On hold for a price dispute");
      onDone();
      return;
    }
    toast.error("Couldn't put it on hold", { description: describeExit(exit) });
  };
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim() !== "" && !pending) void save();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>What is in dispute?</Label>
        <Textarea
          id={id}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. They expected last year's price on line 2"
          maxLength={500}
          rows={3}
          autoFocus
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || reason.trim() === ""}>
          {pending ? "Holding…" : "Put on hold"}
        </Button>
      </DialogFooter>
    </form>
  );
}
