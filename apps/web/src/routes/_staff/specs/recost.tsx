import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CustomerCode,
  SpecRecostBreak,
  SpecRecostItem,
  SpecRecostPreview,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RefreshCwIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { FillLine, fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, linePrice, qty } from "@/lib/format";
import { number, searchParams } from "@/lib/search-params";
import {
  applySpecRecostMutation,
  previewSpecRecostLookup,
  recostKeys,
  specRecostAtom,
  specRecostsAtom,
} from "@/rpc/price-changes";
import { allMachinesAtom } from "@/rpc/setup";

/** A machine code; one that looks like a number arrives from the URL as a number. */
const code = (value: unknown) =>
  typeof value === "number" ? String(value) : typeof value === "string" ? value : undefined;

const recostSearch = searchParams({
  machine: code,
  board: number,
  customer: code,
  recost: number,
});

export const Route = createFileRoute("/_staff/specs/recost")({
  validateSearch: recostSearch,
  component: RecostPage,
});

function RecostPage() {
  const search = Route.useSearch();
  return (
    <Page
      title="Recost items"
      description="Cost items again on the quote engine from today's price books, quoting rates and exchange rate. Only pending and unapproved items never ordered change; approved items keep their prices, which follow price increases."
    >
      <ClientOnly>
        <RecostForm key={`${search.machine}-${search.board}-${search.customer}`} />
        <PastRecosts />
        {search.recost !== undefined && <RecostDetail id={search.recost} />}
      </ClientOnly>
    </Page>
  );
}

/** One line of a recost: an item's quantity break (none for an item with no breaks). */
interface BreakRow {
  readonly item: SpecRecostItem;
  readonly at: SpecRecostBreak | null;
}

const itemKey = (i: SpecRecostItem) => `${i.specNo}.${i.versionNo}`;

const breakRows = (items: ReadonlyArray<SpecRecostItem>): ReadonlyArray<BreakRow> =>
  items.flatMap(
    (item): ReadonlyArray<BreakRow> =>
      item.breaks.length === 0 ? [{ item, at: null }] : item.breaks.map((at) => ({ item, at })),
  );

const breakColumns: ReadonlyArray<Column<BreakRow>> = [
  { header: "Qty", cell: (r) => qty(r.at?.quantity), numeric: true },
  {
    header: "Old cost per 1000",
    cell: (r) => linePrice(r.at?.oldCostPer1000, 1000),
    numeric: true,
  },
  {
    header: "New cost per 1000",
    cell: (r) => linePrice(r.at?.newCostPer1000, 1000),
    numeric: true,
  },
  { header: "Old price each", cell: (r) => linePrice(r.at?.oldPriceEach, 1), numeric: true },
  {
    header: "New price each",
    cell: (r) =>
      r.at && r.at.newPriceEach === null ? "dropped" : linePrice(r.at?.newPriceEach, 1),
    numeric: true,
  },
  { header: "Pinned", cell: (r) => (r.at?.priceFixed ? "Pinned" : "—"), className: "w-full" },
];

/** Items under a heading row each, with a line for every quantity break. */
function RecostItems({
  items,
  pick,
}: {
  readonly items: ReadonlyArray<SpecRecostItem>;
  /** The tick box that picks an item to recost. */
  readonly pick?: (item: SpecRecostItem) => ReactNode;
}) {
  return (
    <DataTable
      rows={breakRows(items)}
      rowKey={(r) => `${itemKey(r.item)}:${r.at?.quantity ?? ""}`}
      columns={breakColumns}
      groupBy={{
        key: (r) => itemKey(r.item),
        label: ([first]) =>
          first && (
            <span className="flex items-center gap-3">
              {pick?.(first.item)}
              <SpecLink specNo={first.item.specNo} versionNo={first.item.versionNo} />
              <span className="whitespace-nowrap">
                {first.item.customerName} <CustomerLink code={first.item.customerCode} />
              </span>
              <span
                className="text-muted-foreground min-w-0 flex-1 truncate font-normal [contain:inline-size]"
                title={first.item.description}
              >
                {first.item.description}
              </span>
            </span>
          ),
      }}
    />
  );
}

function RecostForm() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useAccess();
  const machines = AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => []);
  const previewCall = useAtomSet(previewSpecRecostLookup, { mode: "promiseExit" });
  const applyCall = useAtomSet(applySpecRecostMutation, { mode: "promiseExit" });
  const [preview, setPreview] = useState<SpecRecostPreview | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scope = {
    ...(search.machine ? { machineCode: search.machine } : {}),
    ...(search.board ? { stockBoardPartId: search.board } : {}),
    ...(search.customer ? { customerCode: search.customer as CustomerCode } : {}),
  };
  const setScope = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch, recost: undefined }), replace: true });

  const runPreview = async () => {
    setPending(true);
    setError(null);
    const exit = await previewCall({ payload: scope });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit) ?? "The server did not answer.");
      return;
    }
    setPreview(exit.value);
    setChosen(new Set(exit.value.items.filter((i) => i.recostable).map((i) => i.specNo)));
  };

  const runApply = async () => {
    if (!preview) return;
    if (reason.trim() === "") {
      setError("Give the reason for the recost.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await applyCall({
      payload: { ...scope, specNos: [...chosen], reason: reason.trim() },
      reactivityKeys: recostKeys,
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit) ?? "The server did not answer.");
      return;
    }
    const n = exit.value.items.length;
    toast.success(`Recosted ${n} item${n === 1 ? "" : "s"}`);
    setPreview(null);
    setReason("");
    void navigate({ search: (prev) => ({ ...prev, recost: exit.value.id }), replace: true });
  };

  const recostable = preview?.items.filter((i) => i.recostable) ?? [];
  const skipped = preview?.items.filter((i) => !i.recostable) ?? [];
  const canApply = access.canCall("applySpecRecost");

  const pick = (i: SpecRecostItem) => (
    <Checkbox
      aria-label={`Recost ${i.specNo}`}
      checked={chosen.has(i.specNo)}
      onCheckedChange={(on) =>
        setChosen((prev) => {
          const next = new Set(prev);
          if (on === true) next.add(i.specNo);
          else next.delete(i.specNo);
          return next;
        })
      }
    />
  );

  return (
    <Section title="What to recost">
      <div className="grid gap-5">
        <div className="flex flex-wrap items-end gap-4">
          <SelectFilter
            label="Machine on the route"
            value={search.machine}
            allLabel="Any machine"
            options={machines.map((m) => [m.code, `${m.code} ${m.description}`] as const)}
            onChange={(machine) => {
              setPreview(null);
              setScope({ machine });
            }}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="recost-customer">Customer</Label>
            <CustomerPicker
              id="recost-customer"
              className="w-60"
              value={search.customer ?? null}
              noneLabel="All customers"
              placeholder="All customers"
              onChange={(customer) => {
                setPreview(null);
                setScope({ customer: customer ?? undefined });
              }}
            />
          </div>
          {search.board !== undefined && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPreview(null);
                setScope({ board: undefined });
              }}
            >
              Made from board {preview?.scopeLabel.match(/board (\S+)/)?.[1] ?? `#${search.board}`}
              <XIcon />
            </Button>
          )}
          <Button onClick={() => void runPreview()} disabled={pending}>
            <RefreshCwIcon />
            {pending && !preview ? "Checking…" : "Preview"}
          </Button>
        </div>

        {preview && (
          <div className="grid gap-4">
            <p className="text-sm" aria-live="polite">
              <span className="font-medium">{preview.scopeLabel}:</span>{" "}
              {recostable.length === 0
                ? "nothing to recost."
                : `${recostable.length} item${recostable.length === 1 ? "" : "s"} can be recosted.`}
              {preview.notCosted > 0 && (
                <span className="text-muted-foreground">
                  {" "}
                  {preview.notCosted} never costed on the quote engine (cost one from its Costing
                  panel first).
                </span>
              )}
            </p>
            {recostable.length > 0 && (
              <section aria-label="Items to recost">
                <RecostItems items={recostable} pick={pick} />
              </section>
            )}
            {skipped.length > 0 && (
              <div className="grid gap-1">
                <h3 className="text-sm font-medium">Left as they are</h3>
                <ul className="text-muted-foreground grid gap-0.5 text-sm" aria-label="Skipped">
                  {skipped.map((i) => (
                    <li key={i.specNo}>
                      <span className="font-mono">{itemNumber(i.specNo, i.versionNo)}</span> ·{" "}
                      {i.skipReason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {canApply && recostable.length > 0 && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="grid flex-1 gap-1.5">
                  <Label htmlFor="recost-reason">Reason</Label>
                  <Input
                    id="recost-reason"
                    value={reason}
                    maxLength={500}
                    placeholder="Kept with the old and new prices"
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <Button
                  variant="destructive"
                  disabled={pending || chosen.size === 0}
                  onClick={() => void runApply()}
                >
                  {pending
                    ? "Recosting…"
                    : `Recost ${chosen.size} item${chosen.size === 1 ? "" : "s"}`}
                </Button>
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </div>
    </Section>
  );
}

function PastRecosts() {
  const navigate = Route.useNavigate();
  return (
    <Section title="Past recosts" description="Who recosted what, when and why.">
      <QueryView atom={specRecostsAtom}>
        {(runs) => (
          <DataTable
            rows={runs}
            rowKey={(r) => r.id}
            empty="Nothing recosted yet."
            columns={[
              {
                header: "When",
                cell: (r) => dateTime(r.createdAt),
                sort: (r) => r.createdAt.getTime(),
              },
              {
                header: "Items",
                cell: (r) => <OneLine className="max-w-80">{r.scopeLabel}</OneLine>,
                sort: (r) => r.scopeLabel,
              },
              {
                header: "Recosted",
                cell: (r) => qty(r.specCount),
                numeric: true,
                sort: (r) => r.specCount,
              },
              {
                header: "Reason",
                cell: (r) => <FillLine>{r.reason}</FillLine>,
                className: fillColumn,
              },
              {
                header: "By",
                priority: 2,
                cell: (r) => <OneLine className="max-w-48">{r.createdBy}</OneLine>,
                sort: (r) => r.createdBy,
              },
              {
                header: <span className="sr-only">Actions</span>,
                cell: (r) => (
                  <Button
                    variant="outline"
                    size="sm"
                    className="compact:h-6 compact:px-2 compact:text-xs"
                    onClick={() =>
                      navigate({ search: (prev) => ({ ...prev, recost: r.id }), replace: true })
                    }
                  >
                    Show
                  </Button>
                ),
                className: "w-0 text-right",
              },
            ]}
          />
        )}
      </QueryView>
    </Section>
  );
}

function RecostDetail({ id }: { readonly id: number }) {
  return (
    <QueryView atom={specRecostAtom(id)}>
      {(run) => (
        <Section
          title={`Recost of ${dateTime(run.createdAt)}`}
          description={`${run.scopeLabel} · ${run.reason}${run.createdBy ? ` · ${run.createdBy}` : ""}`}
        >
          <section aria-label="Recosted items">
            <RecostItems items={run.items} />
          </section>
        </Section>
      )}
    </QueryView>
  );
}
