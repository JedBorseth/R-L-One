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
import { useId, useState } from "react";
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

/** The set as `saveQuoteSet` takes it, with `parts` in order. */
const inputOf = (set: QuoteSet, parts: ReadonlyArray<QuoteSetPart>): SaveQuoteSetInput => {
  const place = new Map(parts.map((p, i) => [p.seq, i + 1]));
  return {
    id: set.id,
    name: set.name,
    priceBy: set.priceBy,
    // A part whose parent moved or went is included where the parent is now, if anywhere.
    parts: parts.map((p) => ({
      quoteNo: p.quoteNo,
      perSet: p.perSet,
      includedIn: p.includedIn === null ? null : (place.get(p.includedIn) ?? null),
    })),
  };
};

/**
 * A multi-part quote (docs/quoting.md, "Multi-part quotes"): this customer's quotes sold together
 * as parts A, B, C, priced a part or a set, a part's price included in another's. Each change
 * saves by itself; a part keeps its own page, prices and approval.
 */
export function QuoteSetPanel({ quote }: { readonly quote: Quote }) {
  const id = useId();
  const { canCall } = useAccess();
  const save = useAtomSet(saveQuoteSetAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteQuoteSetAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const { set } = quote;
  const mayEdit = canCall("saveQuoteSet");
  const open = mayEdit && (set?.parts ?? [quote]).every((p) => p.status === "draft");

  const run = async (payload: SaveQuoteSetInput) => {
    setBusy(true);
    const nos = new Set([...payload.parts, ...(set?.parts ?? [])].map((p) => p.quoteNo));
    const exit = await save({ payload, reactivityKeys: [...nos].flatMap(quoteKeys) });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't change the parts", { description: describeExit(exit) });
    }
  };

  if (set === null) {
    return (
      <Panel
        title="Parts"
        description="Quote several items as one: parts A, B and C, each with its own prices, or one price for the set"
        className="w-full max-w-3xl"
      >
        {quote.customerCode === null ? (
          <p className="text-muted-foreground text-sm">Pick the quote's customer first.</p>
        ) : !open ? (
          <p className="text-muted-foreground text-sm">
            This quote stands alone.
            {mayEdit && " Requote it to make it a part of a multi-part quote."}
          </p>
        ) : (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void run({
                name: "",
                priceBy: "part",
                parts: [{ quoteNo: quote.quoteNo, perSet: 1, includedIn: null }],
              })
            }
          >
            <PlusIcon />
            Make it a multi-part quote
          </Button>
        )}
      </Panel>
    );
  }

  const { parts } = set;
  const change = (next: ReadonlyArray<QuoteSetPart>, patch: Partial<SaveQuoteSetInput> = {}) =>
    void run({ ...inputOf(set, next), ...patch });
  const move = (i: number, by: -1 | 1) => {
    const next = [...parts];
    const [part] = next.splice(i, 1);
    if (part) next.splice(i + by, 0, part);
    change(next);
  };
  const edit = (seq: number, patch: Partial<QuoteSetPart>) =>
    change(parts.map((p) => (p.seq === seq ? { ...p, ...patch } : p)));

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
            key={set.name}
            id={`${id}-name`}
            defaultValue={set.name}
            maxLength={200}
            disabled={!mayEdit || busy}
            placeholder="e.g. Display kit"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name !== set.name) change(parts, { name });
            }}
          />
        </QField>
        <Segmented
          label="The customer is quoted"
          value={set.priceBy}
          disabled={!open || busy}
          options={[
            { value: "part", label: "A price for each part" },
            { value: "set", label: "One price for the set" },
          ]}
          onChange={(priceBy) => change(parts, { priceBy })}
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
                disabled={!open || busy}
                onChange={(v) => {
                  const perSet = Math.round(v ?? 0);
                  if (perSet >= 1 && perSet !== p.perSet) edit(p.seq, { perSet });
                }}
              />
              <QField label={`Price of part ${letter}`} htmlFor={`${id}-in-${p.seq}`}>
                <Select
                  value={p.includedIn === null ? OWN_PRICE : String(p.includedIn)}
                  disabled={!open || busy}
                  onValueChange={(v) =>
                    edit(p.seq, { includedIn: v === OWN_PRICE ? null : Number(v) })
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
                    disabled={busy || i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move part ${letter} down`}
                    disabled={busy || i === parts.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Take part ${letter} out`}
                    disabled={busy || parts.length === 1}
                    onClick={() => change(parts.filter((o) => o.seq !== p.seq))}
                  >
                    <XIcon />
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {open && quote.customerCode !== null && parts.length < MAX_SET_PARTS && (
        <AddPart
          customerCode={quote.customerCode}
          exclude={parts.map((p) => p.quoteNo)}
          disabled={busy}
          onAdd={(quoteNo) =>
            change(parts, {
              parts: [...inputOf(set, parts).parts, { quoteNo, perSet: 1, includedIn: null }],
            })
          }
        />
      )}
      {mayEdit && !open && (
        <p className="text-muted-foreground text-sm">
          A part has gone to the customer, so the parts stay as they have them. Requote the parts to
          change how they go together.
        </p>
      )}
      <SetPriceList set={set} />
    </Panel>
  );
}

/** What the customer is asked for: the set's prices, or each part's with those included in it. */
function SetPriceList({ set }: { readonly set: QuoteSet }) {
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
  disabled,
  onAdd,
}: {
  readonly customerCode: string;
  readonly exclude: ReadonlyArray<number>;
  readonly disabled: boolean;
  readonly onAdd: (quoteNo: number) => void;
}) {
  const result = useAtomValue(customerQuotesQuery(customerCode));
  if (!AsyncResult.isSuccess(result)) return null;
  const drafts = result.value
    .filter((q) => q.status === "draft" && !exclude.includes(q.quoteNo))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return (
    <div className="flex flex-wrap items-center gap-2">
      {drafts.length > 0 && (
        <Select value="" disabled={disabled} onValueChange={(v) => v && onAdd(Number(v))}>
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
