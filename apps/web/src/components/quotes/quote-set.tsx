import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  MAX_SET_PARTS,
  openParts,
  partLetter,
  partPrices,
  type Quote,
  type QuoteSet,
  type QuoteSetPart,
  type SaveQuoteSetInput,
  setPriceProblem,
  setPrices,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { customerQuotesQuery, deleteQuoteSetAtom, saveQuoteSetAtom } from "@/rpc/quote-workflow";
import { quoteKeys } from "@/rpc/quotes";
import { QuoteStatusBadge } from "./editor/badges";
import { NumberInput, QField, Segmented } from "./fields";
import { cadUnit } from "./quote-copy";

const OWN_PRICE = "own";

/** The set as it is on screen: as saved, with the changes made since. */
interface SetShown {
  readonly name: string;
  readonly priceBy: QuoteSet["priceBy"];
  readonly parts: ReadonlyArray<QuoteSetPart>;
  /** Drafts picked as parts that the server hasn't answered with yet: they go last. */
  readonly added: ReadonlyArray<{ readonly quoteNo: number; readonly reference: string }>;
}

/** `parts` lettered in the order they are in. */
const inOrder = (parts: ReadonlyArray<QuoteSetPart>): ReadonlyArray<QuoteSetPart> => {
  const place = new Map(parts.map((p, i) => [p.seq, i + 1]));
  return parts.map((p, i) => ({
    ...p,
    seq: i + 1,
    // A part whose parent moved or went is included where the parent is now, if anywhere.
    includedIn: p.includedIn === null ? null : (place.get(p.includedIn) ?? null),
  }));
};

const inputOf = (id: number, set: SetShown): SaveQuoteSetInput => ({
  id,
  name: set.name,
  priceBy: set.priceBy,
  parts: [
    ...set.parts.map((p) => ({ quoteNo: p.quoteNo, perSet: p.perSet, includedIn: p.includedIn })),
    ...set.added.map((p) => ({ quoteNo: p.quoteNo, perSet: 1, includedIn: null })),
  ],
});

/**
 * The set on screen, and a way to change it. A change shows at once and is saved after the one
 * before it, starting from what is on screen: nothing typed or picked during a save is lost.
 */
function useSetChanges(set: QuoteSet | null) {
  const save = useAtomSet(saveQuoteSetAtom, { mode: "promiseExit" });
  const [changed, setChanged] = useState<SetShown | null>(null);
  const latest = useRef<SetShown | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const saved: SetShown | null = set && {
    name: set.name,
    priceBy: set.priceBy,
    parts: set.parts,
    added: [],
  };
  const show = (next: SetShown | null) => {
    latest.current = next;
    setChanged(next);
  };
  const saveAll = async (id: number, touched: Set<number>) => {
    let sent: SetShown | null = null;
    while (latest.current !== null && latest.current !== sent) {
      sent = latest.current;
      const payload = inputOf(id, sent);
      for (const p of payload.parts) touched.add(p.quoteNo);
      const exit = await save({ payload, reactivityKeys: [...touched].flatMap(quoteKeys) });
      if (Exit.isFailure(exit)) {
        show(null);
        toast.error("Couldn't change the parts", { description: describeExit(exit) });
        return;
      }
      if (latest.current === sent) {
        const { name, priceBy, parts } = exit.value;
        show({ name, priceBy, parts, added: [] });
        return;
      }
    }
  };
  // The saved set has loaded: show it.
  useEffect(() => {
    if (saving.current === null) show(null);
  }, [set]);
  return {
    shown: changed ?? saved,
    change: (edit: (now: SetShown) => SetShown) => {
      const now = latest.current ?? saved;
      if (set === null || now === null) return;
      const next = edit(now);
      show({ ...next, parts: inOrder(next.parts) });
      saving.current ??= saveAll(set.id, new Set(set.parts.map((p) => p.quoteNo))).finally(() => {
        saving.current = null;
      });
    },
    /** Once every change made so far is saved. */
    settled: async () => {
      await saving.current;
    },
  };
}

/**
 * A multi-part quote (docs/quoting.md, "Multi-part quotes"): this customer's quotes sold together
 * as parts A, B, C, priced a part or a set, a part's price included in another's. Each change
 * saves by itself; a part keeps its own page, prices and approval.
 */
export function QuoteSetPanel({
  quote,
  picked,
}: {
  readonly quote: Quote;
  /** A customer is picked on the page, saved or not. */
  readonly picked: boolean;
}) {
  const id = useId();
  const { canCall } = useAccess();
  const make = useAtomSet(saveQuoteSetAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteQuoteSetAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const { set } = quote;
  const { shown, change, settled } = useSetChanges(set);
  const mayEdit = canCall("saveQuoteSet");
  const open = mayEdit && (set?.parts ?? [quote]).every((p) => p.status === "draft");

  if (set === null || shown === null) {
    return (
      <Panel
        title="Parts"
        description="Quote several items as one: parts A, B and C, each with its own prices, or one price for the set"
        className="w-full max-w-3xl"
      >
        {quote.customerCode === null ? (
          <p className="text-muted-foreground text-sm">
            {picked
              ? "Save the quote first: its customer is picked but not saved yet."
              : "Pick the quote's customer first."}
          </p>
        ) : !open ? (
          <p className="text-muted-foreground text-sm">
            This quote stands alone.
            {mayEdit && " Requote it to make it a part of a multi-part quote."}
          </p>
        ) : (
          <Button
            size="sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const exit = await make({
                payload: {
                  name: "",
                  priceBy: "part",
                  parts: [{ quoteNo: quote.quoteNo, perSet: 1, includedIn: null }],
                },
                reactivityKeys: quoteKeys(quote.quoteNo),
              });
              setBusy(false);
              if (Exit.isFailure(exit)) {
                toast.error("Couldn't make it a multi-part quote", {
                  description: describeExit(exit),
                });
              }
            }}
          >
            <PlusIcon />
            Make it a multi-part quote
          </Button>
        )}
      </Panel>
    );
  }

  const { parts, added } = shown;
  // By quote number: a letter may be another part's by the time a change is made.
  const move = (quoteNo: number, by: -1 | 1) =>
    change((now) => {
      const next = [...now.parts];
      const i = next.findIndex((p) => p.quoteNo === quoteNo);
      const [part] = next.splice(i, 1);
      if (part) next.splice(i + by, 0, part);
      return { ...now, parts: next };
    });
  const edit = (quoteNo: number, patch: Partial<QuoteSetPart>) =>
    change((now) => ({
      ...now,
      parts: now.parts.map((p) => (p.quoteNo === quoteNo ? { ...p, ...patch } : p)),
    }));

  return (
    <Panel
      title="Parts"
      description="These quotes go to the customer together: one copy, sent and printed as one"
      action={
        open && canCall("deleteQuoteSet") ? (
          <ConfirmButton
            variant="ghost"
            size="sm"
            title="Take the multi-part quote apart?"
            description="Each part stays as a quote of its own."
            confirmLabel="Take it apart"
            onConfirm={async () => {
              await settled();
              const exit = await remove({
                payload: { id: set.id },
                reactivityKeys: parts.flatMap((p) => quoteKeys(p.quoteNo)),
              });
              if (Exit.isSuccess(exit)) toast.success("The parts are separate quotes again");
              return exit;
            }}
          >
            Take apart
          </ConfirmButton>
        ) : undefined
      }
      contentClassName="grid gap-4"
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <QField label="What the set is called (on the customer's copy)" htmlFor={`${id}-name`}>
          <Input
            key={shown.name}
            id={`${id}-name`}
            defaultValue={shown.name}
            maxLength={200}
            disabled={!mayEdit}
            placeholder="e.g. Display kit"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name !== shown.name) change((now) => ({ ...now, name }));
            }}
          />
        </QField>
        <Segmented
          label="The customer is quoted"
          value={shown.priceBy}
          disabled={!open}
          options={[
            { value: "part", label: "A price for each part" },
            { value: "set", label: "One price for the set" },
          ]}
          onChange={(priceBy) => change((now) => ({ ...now, priceBy }))}
        />
      </div>
      <ol aria-label="Parts" className="divide-y rounded-lg border">
        {parts.map((p, i) => {
          const letter = partLetter(p.seq);
          return (
            <li
              key={p.quoteNo}
              className="grid gap-2 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_7rem_12rem_auto] md:items-end"
            >
              <div className="min-w-0 self-center">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="bg-muted rounded px-1.5 font-semibold">{letter}</span>
                  {p.quoteNo === quote.quoteNo ? (
                    <span className="font-mono font-medium">{p.reference} (this quote)</span>
                  ) : (
                    <Link
                      to="/quotes/$quoteNo"
                      params={{ quoteNo: String(p.quoteNo) }}
                      className="font-mono font-medium underline-offset-4 hover:underline"
                    >
                      {p.reference}
                    </Link>
                  )}
                  <QuoteStatusBadge status={p.status} />
                </div>
                <p className="text-muted-foreground truncate text-xs">
                  {p.title || p.description || "Untitled"}
                </p>
              </div>
              <NumberInput
                label={`In one set, part ${letter}`}
                value={p.perSet}
                min={1}
                disabled={!open}
                onChange={(v) => {
                  const perSet = Math.round(v ?? 0);
                  if (perSet >= 1 && perSet !== p.perSet) edit(p.quoteNo, { perSet });
                }}
              />
              <QField label={`Price of part ${letter}`} htmlFor={`${id}-in-${p.seq}`}>
                <Select
                  value={p.includedIn === null ? OWN_PRICE : String(p.includedIn)}
                  disabled={!open}
                  onValueChange={(v) =>
                    edit(p.quoteNo, { includedIn: v === OWN_PRICE ? null : Number(v) })
                  }
                >
                  <SelectTrigger id={`${id}-in-${p.seq}`} className="h-9 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={OWN_PRICE}>Its own</SelectItem>
                    {parts
                      .filter((o) => o.seq !== p.seq && o.includedIn === null)
                      .map((o) => (
                        <SelectItem key={o.seq} value={String(o.seq)}>
                          Included in part {partLetter(o.seq)}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </QField>
              {open && (
                <div className="flex gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move part ${letter} up`}
                    disabled={i === 0}
                    onClick={() => move(p.quoteNo, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move part ${letter} down`}
                    disabled={i === parts.length - 1}
                    onClick={() => move(p.quoteNo, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Take part ${letter} out`}
                    disabled={parts.length === 1}
                    onClick={() =>
                      change((now) => ({
                        ...now,
                        parts: now.parts.filter((o) => o.quoteNo !== p.quoteNo),
                      }))
                    }
                  >
                    <XIcon />
                  </Button>
                </div>
              )}
            </li>
          );
        })}
        {added.map((p) => (
          <li key={p.quoteNo} className="text-muted-foreground px-3 py-2.5 text-sm">
            Adding <span className="font-mono">{p.reference}</span>…
          </li>
        ))}
      </ol>
      {open && quote.customerCode !== null && parts.length + added.length < MAX_SET_PARTS && (
        <AddPart
          customerCode={quote.customerCode}
          exclude={[...parts, ...added].map((p) => p.quoteNo)}
          onAdd={(part) => change((now) => ({ ...now, added: [...now.added, part] }))}
        />
      )}
      {mayEdit && !open && (
        <p className="text-muted-foreground text-sm">
          A part has gone to the customer, so the parts stay as they have them. Requote the parts to
          change how they go together.
        </p>
      )}
      <SetPriceList set={shown} />
    </Panel>
  );
}

/** What the customer is asked for: the set's prices, or each part's with those included in it. */
function SetPriceList({ set }: { readonly set: Pick<QuoteSet, "priceBy" | "parts"> }) {
  const parts = openParts(set.parts);
  const seesPrices = useAccess().can("prices.view");
  if (!seesPrices || parts.length < 2) return null;
  const problem = setPriceProblem({ priceBy: set.priceBy, parts });
  const names = (seqs: ReadonlyArray<number>) => seqs.map(partLetter).join(", ");
  const row = (quantity: string, price: number | null, missing: ReadonlyArray<number>) => (
    <li key={quantity} className="flex justify-between gap-4 py-0.5">
      <span>{quantity}</span>
      <span className={price === null ? "text-muted-foreground" : "font-medium"}>
        {price === null ? `no price on part ${names(missing)}` : cadUnit(price)}
      </span>
    </li>
  );
  return (
    <section aria-label="Prices of the parts" className="max-w-md space-y-3 text-sm tabular-nums">
      {set.priceBy === "set" ? (
        <div>
          <h3 className="font-semibold">A set, every part of it</h3>
          <ul>
            {setPrices(parts).map((p) => row(`${formatInteger(p.sets)} sets`, p.price, p.missing))}
          </ul>
        </div>
      ) : (
        parts
          .filter((p) => p.includedIn === null)
          .map((p) => {
            const included = parts.filter((o) => o.includedIn === p.seq).map((o) => o.seq);
            return (
              <div key={p.seq}>
                <h3 className="font-semibold">
                  Part {partLetter(p.seq)}
                  {included.length > 0 && `, with ${names(included)}`}
                </h3>
                <ul>
                  {partPrices(parts, p.seq).map((b) =>
                    row(formatInteger(b.quantity), b.unitPrice, b.missing),
                  )}
                </ul>
              </div>
            );
          })
      )}
      {problem !== null && (
        <p role="note" className="text-warning-ink">
          Can't be sent yet: {problem}.
        </p>
      )}
    </section>
  );
}

/** The customer's other drafts, to add one. */
function AddPart({
  customerCode,
  exclude,
  onAdd,
}: {
  readonly customerCode: string;
  readonly exclude: ReadonlyArray<number>;
  readonly onAdd: (part: { quoteNo: number; reference: string }) => void;
}) {
  const result = useAtomValue(customerQuotesQuery(customerCode));
  if (!AsyncResult.isSuccess(result)) return null;
  const drafts = result.value
    .filter((q) => q.status === "draft" && !exclude.includes(q.quoteNo))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return (
    <div className="flex flex-wrap items-center gap-2">
      {drafts.length > 0 && (
        <Select
          none="No other part"
          value=""
          onValueChange={(v) => {
            const picked = drafts.find((q) => String(q.quoteNo) === v);
            if (picked) onAdd({ quoteNo: picked.quoteNo, reference: picked.reference });
          }}
        >
          <SelectTrigger className="w-full sm:w-80" aria-label="Add a part">
            <SelectValue placeholder="Add one of their drafts as a part…" />
          </SelectTrigger>
          <SelectContent>
            {drafts.map((q) => (
              <SelectItem key={q.quoteNo} value={String(q.quoteNo)}>
                {q.reference} · {q.title || q.description || "Untitled"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <p className="text-muted-foreground text-xs">
        {drafts.length === 0
          ? "This customer has no other drafts. Quote the next part, then add it here."
          : "Quote each part on its own first, then add it here."}
      </p>
    </div>
  );
}
