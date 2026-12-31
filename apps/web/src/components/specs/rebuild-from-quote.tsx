import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type ItemRebuildStart,
  itemNumber,
  type QuoteTypeId,
  type SpecDetail,
} from "@rl-one/domain";
import { quoteEngines } from "@rl-one/domain/quoting";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { HammerIcon } from "lucide-react";
import { useId, useState } from "react";
import { ServerError } from "@/components/estimating/dialog-parts";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { itemRebuildQuery, startItemRebuildAtom } from "@/rpc/item-rebuild";
import { quotesKey } from "@/rpc/quotes";

interface Props {
  readonly spec: SpecDetail;
  /** The version picked on the page; without one, the version orders use. */
  readonly version: number | undefined;
}

/**
 * "Rebuild from quote" on the item page (docs/quoting.md): starts a quote filled in from the
 * item, or goes on with the one already started.
 */
export function RebuildFromQuote({ spec, version }: Props) {
  const { canCall } = useAccess();
  if (!canCall("startItemRebuild") || spec.archived || spec.boughtIn) return null;
  return <RebuildButton spec={spec} version={version} />;
}

function RebuildButton({ spec, version }: Props) {
  const result = useAtomValue(itemRebuildQuery(spec.specNo, version));
  const [open, setOpen] = useState(false);
  if (!AsyncResult.isSuccess(result)) return null;
  const start = result.value;
  if (start.open !== null) {
    return (
      <Button size="sm" variant="outline" asChild>
        <Link to="/quotes/$quoteNo" params={{ quoteNo: String(start.open.quoteNo) }}>
          <HammerIcon />
          Continue rebuild ({start.open.reference})
        </Link>
      </Button>
    );
  }
  if (start.refusal !== null) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <HammerIcon />
        Rebuild from quote
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rebuild item {itemNumber(start.specNo, start.versionNo)}</DialogTitle>
            <DialogDescription>
              Starts a quote filled in from the item. Check it there, then apply it: the item gets a
              new version with its board, sheet, machine steps and pieces, and keeps its number,
              orders and stock.
            </DialogDescription>
          </DialogHeader>
          {open && <StartForm start={start} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function StartForm({
  start,
  onClose,
}: {
  readonly start: ItemRebuildStart;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const begin = useAtomSet(startItemRebuildAtom, { mode: "promiseExit" });
  const [type, setType] = useState<QuoteTypeId>(start.quoteType);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const go = async () => {
    setError(null);
    setPending(true);
    const exit = await begin({
      payload: { specNo: start.specNo, versionNo: start.versionNo, quoteType: type },
      reactivityKeys: [quotesKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      onClose();
      await navigate({
        to: "/quotes/$quoteNo",
        params: { quoteNo: String(exit.value.quoteNo) },
      });
      return;
    }
    setError(describeExit(exit) ?? "The server did not answer. Try again.");
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Quote it as</Label>
        <Select value={type} onValueChange={(v) => setType(v as QuoteTypeId)}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {quoteEngines().map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ServerError message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Starting…" : "Start the quote"}
        </Button>
      </DialogFooter>
    </form>
  );
}
