import { useAtomSet } from "@effect/atom-react";
import {
  MAX_QUOTE_TYPE_CHANGES,
  type Quote,
  QuoteMoveType,
  type QuoteSummary,
  type QuoteTypeChange,
} from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import { useEffect, useId, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { changeQuoteTypeMutation, previewQuoteTypeChangeMutation, quoteKeys } from "@/rpc/quotes";
import { quoteTypeTitle } from "./editor/badges";

type Picked = Pick<QuoteSummary, "quoteNo" | "reference">;

/** Each quote goes where its own style says. */
const BY_STYLE = "style";

/**
 * Moves Custom quotes to the quote type they really are (docs/quoting.md, "Changing a quote's
 * type"): one from its editor, or those picked on the list. Says first what each one loses, what
 * to check on it after and which prices change; typed prices never do.
 */
export function ChangeQuoteTypeDialog({
  quotes,
  open,
  onOpenChange,
  onDone,
}: {
  /** Draft Custom quotes. */
  readonly quotes: ReadonlyArray<Picked>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Every quote is moved; with only one, that quote. */
  readonly onDone: (quote: Quote | undefined) => void;
}) {
  const one = quotes.length === 1;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Change the type of {one ? `quote ${quotes[0]?.reference}` : `${quotes.length} quotes`}
          </DialogTitle>
          <DialogDescription>
            {one ? "The quote keeps its" : "Each quote keeps its"} number, customer, title, notes,
            tooling, files and comments, and every price somebody typed.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ChangeTypeForm quotes={quotes} onCancel={() => onOpenChange(false)} onDone={onDone} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeTypeForm({
  quotes: given,
  onCancel,
  onDone,
}: {
  readonly quotes: ReadonlyArray<Picked>;
  readonly onCancel: () => void;
  readonly onDone: (quote: Quote | undefined) => void;
}) {
  // The ones still to move: a quote that was refused stays, to try again.
  const [quotes, setQuotes] = useState(given);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  const [choice, setChoice] = useState<string>(BY_STYLE);
  const [changes, setChanges] = useState<ReadonlyArray<QuoteTypeChange> | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const preview = useAtomSet(previewQuoteTypeChangeMutation, { mode: "promiseExit" });
  const change = useAtomSet(changeQuoteTypeMutation, { mode: "promiseExit" });
  const typeId = useId();

  useEffect(() => {
    let current = true;
    setChanges(null);
    setFailed(null);
    const to = QuoteMoveType.literals.find((type) => type === choice);
    const load = async () => {
      const all: Array<QuoteTypeChange> = [];
      for (let i = 0; i < quotes.length; i += MAX_QUOTE_TYPE_CHANGES) {
        const exit = await preview({
          payload: {
            quoteNos: quotes.slice(i, i + MAX_QUOTE_TYPE_CHANGES).map((q) => q.quoteNo),
            ...(to === undefined ? {} : { to }),
          },
        });
        if (!current) return;
        if (!Exit.isSuccess(exit)) {
          setFailed(describeExit(exit) ?? "Try again");
          return;
        }
        all.push(...exit.value);
      }
      setChanges(all);
    };
    void load();
    return () => {
      current = false;
    };
  }, [quotes, choice, preview]);

  const movable = (changes ?? []).filter((c) => c.blocked === null && c.to !== null);

  const submit = async () => {
    setPending(true);
    let moved: Quote | undefined;
    const done = new Set<number>();
    const refused: Array<string> = [];
    for (const c of movable) {
      if (c.to === null) continue;
      const exit = await change({
        payload: { quoteNo: c.quoteNo, to: c.to },
        reactivityKeys: quoteKeys(c.quoteNo),
      });
      if (Exit.isSuccess(exit)) {
        moved = exit.value;
        done.add(c.quoteNo);
      } else refused.push(`${c.reference}: ${describeExit(exit) ?? "not saved"}`);
    }
    setPending(false);
    if (done.size > 0) {
      toast.success(
        done.size === 1 && moved
          ? `Quote ${moved.reference} is now under ${quoteTypeTitle(moved.quoteType)}`
          : `${done.size} quotes moved to their type`,
      );
    }
    const left = quotes.filter((q) => !done.has(q.quoteNo));
    if (left.length === 0) {
      onDone(given.length === 1 ? moved : undefined);
      onCancel();
      return;
    }
    setProblems(refused);
    if (done.size > 0) setQuotes(left);
  };

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={typeId}>Move to</Label>
        <Select value={choice} onValueChange={setChoice} disabled={pending}>
          <SelectTrigger id={typeId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={BY_STYLE}>
              {given.length === 1 ? "What its style says" : "What each one's style says"}
            </SelectItem>
            {QuoteMoveType.literals.map((type) => (
              <SelectItem key={type} value={type}>
                {quoteTypeTitle(type)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {failed !== null ? (
        <p role="alert" className="text-critical-ink text-sm">
          Couldn't work out the change: {failed}
        </p>
      ) : changes === null ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <ul
          aria-label="What changes"
          className="divide-border max-h-[50vh] divide-y overflow-y-auto rounded-md border"
        >
          {changes.map((c) => (
            <ChangeRow key={c.quoteNo} change={c} />
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <div role="alert" className="text-critical-ink text-sm">
          <p>Couldn't move:</p>
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || movable.length === 0}>
          {pending
            ? "Changing…"
            : given.length === 1
              ? "Change type"
              : `Change ${movable.length} ${movable.length === 1 ? "quote" : "quotes"}`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ChangeRow({ change: c }: { readonly change: QuoteTypeChange }) {
  const typed = c.breaks.filter((b) => b.typed);
  const worked = c.breaks.filter((b) => !b.typed && b.unitPrice !== b.newUnitPrice);
  const price = (v: number | null) => (v === null ? "no price" : unitPriceText(v));
  return (
    <li aria-label={c.reference} className="space-y-1.5 px-3 py-2.5 text-sm">
      <p className="font-medium">
        {c.reference}
        <span className="text-muted-foreground font-normal">
          {c.title !== "" && ` · ${c.title}`}
          {c.to !== null && c.blocked === null && ` → ${quoteTypeTitle(c.to)}`}
        </span>
      </p>
      {c.blocked !== null ? (
        <p className="text-critical-ink">{c.blocked}</p>
      ) : (
        <>
          {c.lost.length === 0 ? (
            <p className="text-muted-foreground">Everything on it carries across.</p>
          ) : (
            <Lines title="Does not carry across" lines={c.lost} className="text-warning-ink" />
          )}
          {c.check.length > 0 && <Lines title="Check after" lines={c.check} />}
          {typed.length > 0 && (
            <p>
              Typed {typed.length === 1 ? "price stays" : "prices stay"}:{" "}
              {typed
                .map((b) =>
                  b.unitPrice === null
                    ? formatInteger(b.quantity)
                    : `${formatInteger(b.quantity)} at ${price(b.unitPrice)}`,
                )
                .join(", ")}
            </p>
          )}
          {worked.length > 0 && (
            <p>
              Worked out again:{" "}
              {worked
                .map(
                  (b) =>
                    `${formatInteger(b.quantity)} from ${price(b.unitPrice)} to ${price(b.newUnitPrice)}`,
                )
                .join(", ")}
            </p>
          )}
          {c.clearsApproval && (
            <p className="text-warning-ink">Its approval goes: it needs approving again.</p>
          )}
        </>
      )}
    </li>
  );
}

function Lines({
  title,
  lines,
  className,
}: {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly className?: string;
}) {
  return (
    <div className={className}>
      <p>{title}:</p>
      <ul className="list-disc pl-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
