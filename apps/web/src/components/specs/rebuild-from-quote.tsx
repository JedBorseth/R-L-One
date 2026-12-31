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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
import { specsKey } from "@/rpc/specs";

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
            <DialogTitle>
              Rebuild item{" "}
              {start.newer.length === 0 ? itemNumber(start.specNo, start.versionNo) : start.specNo}
            </DialogTitle>
            <DialogDescription>
              Starts a quote filled in from the item. Check it there, then apply it: the item gets a
              new version with its board, sheet, machine steps and pieces, and keeps its number,
              orders and stock.
            </DialogDescription>
          </DialogHeader>
          {open && <StartForm spec={spec} start={start} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function StartForm({
  spec,
  start,
  onClose,
}: {
  readonly spec: SpecDetail;
  readonly start: ItemRebuildStart;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const begin = useAtomSet(startItemRebuildAtom, { mode: "promiseExit" });
  // With a later version waiting, which one is right is for the person to say.
  const [from, setFrom] = useState<number | null>(
    start.newer.length === 0 ? start.versionNo : null,
  );
  const [discard, setDiscard] = useState(false);
  const [picked, setPicked] = useState<QuoteTypeId>();
  const source = useAtomValue(itemRebuildQuery(start.specNo, from ?? start.versionNo));
  const type = picked ?? (AsyncResult.isSuccess(source) ? source.value.quoteType : start.quoteType);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const go = async () => {
    if (from === null) return;
    setError(null);
    setPending(true);
    const exit = await begin({
      payload: {
        specNo: start.specNo,
        versionNo: from,
        quoteType: type,
        ...(discard && from === start.versionNo ? { discardNewer: true } : {}),
      },
      reactivityKeys: [quotesKey, specsKey],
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
      {start.newer.length > 0 && (
        <LaterVersions
          spec={spec}
          start={start}
          from={from}
          onFrom={setFrom}
          discard={discard}
          onDiscard={setDiscard}
        />
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Quote it as</Label>
        <Select value={type} onValueChange={(v) => setPicked(v as QuoteTypeId)}>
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
        <Button type="submit" disabled={pending || from === null}>
          {pending ? "Starting…" : "Start the quote"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * An item with later versions nobody has approved: somebody began a correction, so the person
 * says which version is right before a quote is filled in from the wrong one.
 */
function LaterVersions({
  spec,
  start,
  from,
  onFrom,
  discard,
  onDiscard,
}: {
  readonly spec: SpecDetail;
  readonly start: ItemRebuildStart;
  readonly from: number | null;
  readonly onFrom: (versionNo: number) => void;
  readonly discard: boolean;
  readonly onDiscard: (discard: boolean) => void;
}) {
  const { canCall } = useAccess();
  const id = useId();
  const name = (versionNo: number) => itemNumber(start.specNo, versionNo);
  const later = start.newer.map((v) => name(v.versionNo)).join(", ");
  const own = spec.versions.find((v) => v.versionNo === start.versionNo)?.status;
  const choices = [
    ...start.newer,
    { versionNo: start.versionNo, status: own ?? "approved", reason: "" },
  ];
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-2 text-sm font-medium">Rebuild from</legend>
      <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
        {later} {start.newer.length === 1 ? "is a later version" : "are later versions"} nobody has
        approved, so {start.newer.length === 1 ? "it" : "they"} may hold corrections that{" "}
        {name(start.versionNo)} has not.
      </p>
      <RadioGroup
        value={from === null ? "" : String(from)}
        onValueChange={(v) => onFrom(Number(v))}
      >
        {choices.map((v) => (
          <div key={v.versionNo} className="flex items-center gap-3">
            <RadioGroupItem id={`${id}-${v.versionNo}`} value={String(v.versionNo)} />
            <Label htmlFor={`${id}-${v.versionNo}`} className="cursor-pointer font-normal">
              {name(v.versionNo)}, {v.status}
              {v.reason.trim() !== "" && ` (${v.reason.trim()})`}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {from === start.versionNo && canCall("setSpecStatus") && (
        <div className="flex items-center gap-3">
          <Checkbox
            id={`${id}-discard`}
            checked={discard}
            onCheckedChange={(v) => onDiscard(v === true)}
          />
          <Label htmlFor={`${id}-discard`} className="cursor-pointer font-normal">
            Discard {later}: mark {start.newer.length === 1 ? "it" : "them"} dead
          </Label>
        </div>
      )}
    </fieldset>
  );
}
