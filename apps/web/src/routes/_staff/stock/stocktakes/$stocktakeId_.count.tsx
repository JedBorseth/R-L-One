import { useAtomSet } from "@effect/atom-react";
import {
  type Code,
  PalletAlreadyCounted,
  type StocktakeDetail,
  type StocktakeLine,
  sizeSearchText,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { ArrowLeftIcon, CheckIcon, ScanBarcodeIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { parseQuantity } from "@/components/stock/count-rows";
import { FormAlert } from "@/components/stock/form-alert";
import { boardSize, PartNo } from "@/components/stock/part-no";
import { CountsTable, parseStocktakeId, StocktakeNotFound } from "@/components/stock/stocktake";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { dateTime, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { myCountsAtom, recordCountAtom, stocktakeAtom, stocktakeKey } from "@/rpc/stocktakes";

export const Route = createFileRoute("/_staff/stock/stocktakes/$stocktakeId_/count")({
  component: CountPage,
});

/**
 * The counting screen, for phones and tablets: big touch targets, and a code field that
 * takes a USB or Bluetooth barcode scanner acting as a keyboard (a scan types the code and
 * presses Enter). Scan or type a part or pallet number, enter the quantity, Enter again.
 */
function CountPage() {
  const { stocktakeId } = Route.useParams();
  const id = parseStocktakeId(stocktakeId);
  if (id === null) return <StocktakeNotFound id={stocktakeId} />;
  return (
    <QueryView
      atom={stocktakeAtom(id)}
      loading={<DetailPageSkeleton title={`Count stocktake ${id}`} />}
    >
      {(stocktake) => <CountView stocktake={stocktake} />}
    </QueryView>
  );
}

/** A pallet number as scanned or typed ("1234", "P1234"). */
const isPalletCode = (code: string) => /^(?:P|PAL|PALLET)?\s*#?\s*\d{1,9}$/i.test(code);

const sizeOf = (line: StocktakeLine) => boardSize(line.partNo, line.width16ths, line.length16ths);

/** The lines with the typed text in their number, size, description or customer's number. */
const linesLike = (lines: ReadonlyArray<StocktakeLine>, typed: string) => {
  const wanted = sizeSearchText(typed.trim());
  if (wanted.length < 2) return [];
  return lines.filter((l) =>
    [l.partNo, sizeOf(l), l.description, l.customerRef].some(
      (text) => text != null && sizeSearchText(text).includes(wanted),
    ),
  );
};

const isAlreadyCounted = Schema.is(PalletAlreadyCounted);

/** One count as entered, taken out of the boxes when it is sent. */
interface Entry {
  readonly code: string;
  readonly lineId: number | null;
  readonly quantity: number;
  readonly locationCode?: string;
  readonly foundHere?: boolean;
  readonly ifCounted?: "replace" | "add";
}

/** What has to be answered before a count is saved. */
type Question =
  | {
      readonly kind: "where";
      readonly entry: Entry;
      /** The part's lines on the count list, none of them at the location chosen. */
      readonly listed: ReadonlyArray<StocktakeLine>;
      /** Locations to offer that the part isn't listed at. */
      readonly others: ReadonlyArray<string>;
    }
  | { readonly kind: "again"; readonly entry: Entry; readonly earlier: PalletAlreadyCounted };

interface Flash {
  readonly partNo: string;
  readonly locationCode: string;
  readonly quantity: number;
  readonly line: StocktakeLine;
}

function CountView({ stocktake }: { readonly stocktake: StocktakeDetail }) {
  const record = useAtomSet(recordCountAtom, { mode: "promiseExit" });
  const codeRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const locations = [
    ...new Set([
      ...(stocktake.locationCode ? [stocktake.locationCode] : []),
      ...stocktake.lines.map((l) => l.locationCode),
    ]),
  ].sort();
  // Never chosen for the counter when there are several: a part counted at a location that only
  // happened to be selected goes in twice, there and where it really is.
  const [chosen, setLocation] = useState<string | null>(null);
  const location = chosen ?? (locations.length > 1 ? null : (locations[0] ?? "WHSE"));
  const [code, setCode] = useState("");
  const [lineId, setLineId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [saving, setSaving] = useState(false);

  const canCount = useAccess().canCall("recordStocktakeCount");

  // On opening, and back to the boxes once a question is answered.
  useEffect(() => {
    if (question === null) codeRef.current?.focus();
  }, [question]);

  if (!canCount) {
    return (
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <h1 className="text-2xl font-semibold">Stocktake {stocktake.id}</h1>
        <p className="text-muted-foreground">Your role can't record stocktake counts.</p>
        <BackLink id={stocktake.id} />
      </main>
    );
  }

  if (stocktake.status !== "counting") {
    return (
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <h1 className="text-2xl font-semibold">Stocktake {stocktake.id}</h1>
        <p className="text-muted-foreground">
          This stocktake is {stocktake.status}; it takes no more counts.
        </p>
        <BackLink id={stocktake.id} />
      </main>
    );
  }

  const trimmed = code.trim();
  const picked = lineId === null ? undefined : stocktake.lines.find((l) => l.id === lineId);
  const matches = picked
    ? [picked]
    : stocktake.lines.filter((l) => l.partNo.toUpperCase() === trimmed.toUpperCase());
  const match =
    matches.find((l) => l.locationCode === location) ??
    (matches.length === 1 ? matches[0] : undefined);
  /** A number that is a part on the list is that part, as the server reads it. */
  const isPallet = matches.length === 0 && isPalletCode(trimmed);
  const uncountedHere = stocktake.lines.filter(
    (l) => (location === null || l.locationCode === location) && l.countedQty === null,
  );

  /** What a size or the customer's number typed in place of a part number may mean. */
  const alike =
    picked || matches.length > 0
      ? []
      : linesLike(stocktake.lines, trimmed).filter(
          (l) => location === null || l.locationCode === location,
        );
  const offered = alike.length > 0 ? alike : uncountedHere;

  const reset = () => {
    setCode("");
    setLineId(null);
    setQuantity("");
    codeRef.current?.focus();
  };

  const submit = () => {
    if (saving) return;
    setError(null);
    if (lineId === null && trimmed === "") {
      setError("Scan or type a part or pallet number.");
      setQuantity("");
      codeRef.current?.focus();
      return;
    }
    const value = parseQuantity(quantity);
    if (value === null) {
      // Nothing half typed stays for the next digits to be added to.
      setError(
        quantity.trim() === ""
          ? "Enter the quantity counted."
          : `“${quantity.trim()}” isn't a quantity. Enter the number counted.`,
      );
      setQuantity("");
      qtyRef.current?.focus();
      return;
    }
    const entry: Entry = { code: picked ? picked.partNo : trimmed, lineId, quantity: value };
    if (lineId !== null || isPallet) return void save(entry);
    if (location !== null && (matches.length === 0 || match?.locationCode === location)) {
      return void save({ ...entry, locationCode: location });
    }
    if (location === null && match) return void save({ ...entry, lineId: match.id });
    reset();
    setQuestion({
      kind: "where",
      entry,
      listed: matches,
      others: (location === null ? locations : [location]).filter(
        (l) => !matches.some((m) => m.locationCode === l),
      ),
    });
  };

  const save = async (entry: Entry) => {
    setQuestion(null);
    setError(null);
    setSaving(true);
    const exit = await record({
      payload: {
        stocktakeId: stocktake.id,
        quantity: entry.quantity,
        ...(entry.lineId !== null ? { lineId: entry.lineId } : { code: entry.code }),
        ...(entry.locationCode ? { locationCode: entry.locationCode as typeof Code.Type } : {}),
        ...(entry.foundHere ? { foundHere: true } : {}),
        ...(entry.ifCounted ? { ifCounted: entry.ifCounted } : {}),
      },
      reactivityKeys: [stocktakeKey],
    });
    setSaving(false);
    // Saved or refused, the boxes are emptied: digits left behind would join the next count.
    reset();
    if (Exit.isSuccess(exit)) {
      setFlash({
        partNo: exit.value.line.partNo,
        locationCode: exit.value.line.locationCode,
        quantity: entry.quantity,
        line: exit.value.line,
      });
      return;
    }
    setFlash(null);
    const failure = Cause.squash(exit.cause);
    if (isAlreadyCounted(failure)) {
      setQuestion({ kind: "again", entry, earlier: failure });
      return;
    }
    const why = describeCause(exit.cause, {
      NotFound: (e) =>
        e.entity === "Part or pallet"
          ? `There is no part or pallet ${e.key}. Check the number.`
          : "The count list has changed. Refresh and try again.",
    });
    setError(`Not saved: ${qty(entry.quantity)} × ${entry.code}. ${why}`);
  };

  return (
    <main className="mx-auto w-full max-w-2xl space-y-5 px-4 py-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Count · stocktake {stocktake.id}
          </h1>
          <p className="text-muted-foreground text-sm">
            {stocktake.description} · {qty(stocktake.countedLines)} of {qty(stocktake.lineCount)}{" "}
            lines counted
          </p>
        </div>
        <BackLink id={stocktake.id} />
      </header>

      {locations.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Where are you counting?</legend>
          <div className="flex flex-wrap gap-2">
            {locations.map((value) => (
              <Button
                key={value}
                type="button"
                size="lg"
                variant={value === location ? "default" : "outline"}
                aria-pressed={value === location}
                disabled={question !== null}
                className="h-12 min-w-24 text-base"
                onClick={() => {
                  setLocation(value);
                  codeRef.current?.focus();
                }}
              >
                {value}
              </Button>
            ))}
          </div>
        </fieldset>
      )}

      {question && (
        <QuestionPanel
          question={question}
          onSave={(entry) => void save(entry)}
          onDrop={() => setQuestion(null)}
        />
      )}

      <form
        className={cn("bg-card space-y-4 rounded-xl border p-4", question && "hidden")}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="count-code" className="text-base">
            Part or pallet number
          </Label>
          <div className="relative">
            <ScanBarcodeIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-6 -translate-y-1/2" />
            <Input
              id="count-code"
              ref={codeRef}
              value={picked ? picked.partNo : code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="Scan or type"
              className="h-14 pl-12 font-mono text-2xl md:text-2xl"
              readOnly={saving}
              onChange={(event) => {
                setLineId(null);
                setCode(event.target.value);
                // Another part, another count.
                setQuantity("");
              }}
              onKeyDown={(event) => {
                // A scanner ends its code with Enter: move on to the quantity.
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (code.trim() !== "" || lineId !== null) {
                    qtyRef.current?.focus();
                    qtyRef.current?.select();
                  }
                }
              }}
            />
          </div>
          <p className="text-muted-foreground min-h-5 text-sm" aria-live="polite">
            {match
              ? `${[sizeOf(match), match.description || match.partNo].filter(Boolean).join(" · ")}${
                  match.customerRef === null ? "" : ` · ${match.customerRef}`
                } · ${match.locationCode} · book ${qty(match.bookQty)} ${match.unitCode}${
                  match.countedQty === null ? "" : ` · counted so far ${qty(match.countedQty)}`
                }${
                  location === null || match.locationCode === location
                    ? ""
                    : ` · not at ${location}: saving asks where it is`
                }`
              : matches.length > 0
                ? `On the list at ${matches.map((l) => l.locationCode).join(", ")}: saving asks where you counted it.`
                : trimmed === ""
                  ? ""
                  : isPallet
                    ? "Pallet number: sets that pallet to the count."
                    : alike.length > 0
                      ? "Not a part number on the list. If it's one of the lines below, tap it."
                      : "Not on the list here: saving adds it as stock found."}
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="count-quantity" className="text-base">
            Quantity counted
          </Label>
          <Input
            id="count-quantity"
            ref={qtyRef}
            value={quantity}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="0"
            className="h-14 text-right text-2xl tabular-nums md:text-2xl"
            readOnly={saving}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </div>
        <FormAlert message={error} />
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="h-14 flex-1 text-base"
            onClick={() => {
              setError(null);
              reset();
            }}
          >
            Clear
          </Button>
          <Button type="submit" size="lg" className="h-14 flex-[2] text-lg" disabled={saving}>
            <CheckIcon className="size-5" />
            Add count
          </Button>
        </div>
      </form>

      {flash && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
        >
          <p className="text-lg font-semibold">
            Counted {qty(flash.quantity)} × {flash.partNo} at {flash.locationCode}
          </p>
          <p className="text-sm">
            Line total {qty(flash.line.countedQty)} · book {qty(flash.line.bookQty)}
            {flash.line.variance !== null && flash.line.variance !== 0
              ? ` · ${flash.line.variance > 0 ? "+" : ""}${qty(flash.line.variance)}`
              : ""}
          </p>
        </div>
      )}

      {offered.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">
            {alike.length > 0 ? `Lines like “${trimmed}”` : "Still to count"}
            {location === null ? "" : ` at ${location}`} ({qty(offered.length)})
          </h2>
          <ul className="divide-y rounded-xl border">
            {offered.slice(0, 50).map((line) => (
              <li key={line.id}>
                <button
                  type="button"
                  className={cn(
                    "hover:bg-muted flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left",
                    lineId === line.id && "bg-muted",
                  )}
                  onClick={() => {
                    if (question || saving) return;
                    setLineId(line.id);
                    setCode("");
                    setQuantity("");
                    qtyRef.current?.focus();
                  }}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">
                      <PartNo
                        partNo={line.partNo}
                        width16ths={line.width16ths}
                        length16ths={line.length16ths}
                      />
                    </span>
                    <span className="text-muted-foreground block truncate text-sm">
                      {line.description}
                      {line.customerRef !== null && ` · ${line.customerRef}`}
                      {location === null && ` · ${line.locationCode}`}
                    </span>
                  </span>
                  <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
                    book {qty(line.bookQty)} {line.unitCode}
                    {line.countedQty !== null && ` · counted ${qty(line.countedQty)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-base font-semibold">My latest counts</h2>
        <QueryView atom={myCountsAtom(stocktake.id)}>
          {(counts) => (
            <CountsTable
              counts={counts}
              canDelete
              touch
              empty="You have not counted anything yet."
            />
          )}
        </QueryView>
      </section>
    </main>
  );
}

/**
 * Asks before a count that would put stock in twice: a part at a location it isn't listed at,
 * or a pallet counted before. It holds the focus itself, not a button, so a scanner's Enter
 * can't answer it.
 */
function QuestionPanel({
  question,
  onSave,
  onDrop,
}: {
  readonly question: Question;
  readonly onSave: (entry: Entry) => void;
  readonly onDrop: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const { entry } = question;
  const what = `${qty(entry.quantity)} × ${entry.code}`;
  const answer = (label: string, next: Partial<Entry>) => (
    <Button
      key={label}
      type="button"
      size="lg"
      variant="outline"
      className="h-auto min-h-14 w-full justify-start py-2 text-left text-base whitespace-normal"
      onClick={() => onSave({ ...entry, ...next })}
    >
      {label}
    </Button>
  );
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="count-question"
      className="bg-warning-soft text-warning-ink space-y-3 rounded-xl p-4 outline-none"
    >
      {question.kind === "where" ? (
        <>
          <h2 id="count-question" className="text-lg font-semibold">
            Where did you count {what}?
          </h2>
          <p className="text-sm">
            {question.listed.length > 0
              ? `The books have it at ${question.listed.map((l) => l.locationCode).join(", ")}.`
              : "It isn't on the count list, so it is added as stock found."}{" "}
            Nothing is saved yet.
          </p>
          <div className="text-foreground space-y-2">
            {question.listed.map((l) =>
              answer(
                `${l.locationCode} · book ${qty(l.bookQty)}${l.countedQty === null ? "" : ` · counted so far ${qty(l.countedQty)}`}`,
                { lineId: l.id },
              ),
            )}
            {question.others.map((l) =>
              answer(question.listed.length > 0 ? `${l}: it is there too` : l, {
                locationCode: l,
                foundHere: true,
              }),
            )}
          </div>
        </>
      ) : (
        <>
          <h2 id="count-question" className="text-lg font-semibold">
            Pallet P{question.earlier.palletId} is already counted
          </h2>
          <p className="text-sm">
            {qty(question.earlier.quantity)} × {question.earlier.partNo} at{" "}
            {question.earlier.locationCode}
            {question.earlier.countedBy ? `, by ${question.earlier.countedBy}` : ""},{" "}
            {dateTime(question.earlier.countedAt)}. You entered {qty(entry.quantity)}. Nothing is
            saved yet.
          </p>
          <div className="text-foreground space-y-2">
            {answer(`Replace it: the pallet holds ${qty(entry.quantity)}`, {
              ifCounted: "replace",
            })}
            {answer(
              `Add to it: the pallet holds ${qty(question.earlier.quantity + entry.quantity)}`,
              { ifCounted: "add" },
            )}
          </div>
        </>
      )}
      <Button type="button" variant="ghost" size="lg" className="h-12 w-full" onClick={onDrop}>
        Don't save this count
      </Button>
    </section>
  );
}

function BackLink({ id }: { readonly id: number }) {
  return (
    <Button variant="ghost" asChild>
      <Link to="/stock/stocktakes/$stocktakeId" params={{ stocktakeId: String(id) }}>
        <ArrowLeftIcon />
        Stocktake {id}
      </Link>
    </Button>
  );
}
