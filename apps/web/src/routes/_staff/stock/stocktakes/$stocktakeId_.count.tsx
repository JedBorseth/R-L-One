import {
  type AlreadyCounted,
  type StocktakeDetail,
  type StocktakeLine,
  sizedFinder,
  surprising,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeftIcon, CheckIcon, Loader2Icon, ScanBarcodeIcon, WifiOffIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useCatchUp } from "@/components/floor/live";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import {
  type CountEntry,
  type QueuedCount,
  unsavedCounts,
  useCountQueue,
} from "@/components/stock/count-queue";
import { parseQuantity } from "@/components/stock/count-rows";
import { boardSize, PartNo } from "@/components/stock/part-no";
import {
  CountsTable,
  LineCountsDialog,
  parseStocktakeId,
  StocktakeNotFound,
} from "@/components/stock/stocktake";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { dateTime, qty } from "@/lib/format";
import { useTakesScans } from "@/lib/scans";
import { scanTarget, useTouchScreen } from "@/lib/touch-screen";
import { countWord } from "@/lib/units";
import { cn } from "@/lib/utils";
import { myCountsAtom, stocktakeAtom } from "@/rpc/stocktakes";

export const Route = createFileRoute("/_staff/stock/stocktakes/$stocktakeId_/count")({
  component: CountPage,
});

/**
 * The counting screen, for phones and tablets: big touch targets, and a code field that
 * takes a USB or Bluetooth barcode scanner acting as a keyboard (a scan types the code and
 * presses Enter). Scan or type a part or pallet number, enter the quantity, Enter again.
 */
function CountPage() {
  useTouchScreen();
  const { stocktakeId } = Route.useParams();
  const id = parseStocktakeId(stocktakeId);
  if (id === null) return <StocktakeNotFound id={stocktakeId} />;
  return <CountLoader id={id} />;
}

const isCounting = (stocktake: StocktakeDetail) => stocktake.status === "counting";

function CountLoader({ id }: { readonly id: number }) {
  const atom = stocktakeAtom(id);
  useCatchUp(atom, { while: isCounting });
  return (
    <QueryView
      atom={atom}
      // What is being typed, and what isn't saved yet, stays in front of whoever is counting.
      keepShown
      loading={<DetailPageSkeleton title={`Count stocktake ${id}`} />}
    >
      {(stocktake) => <CountView stocktake={stocktake} />}
    </QueryView>
  );
}

/** A pallet number as scanned or typed ("1234", "P1234"). */
const isPalletCode = (code: string) => /^(?:P|PAL|PALLET)?\s*#?\s*\d{1,9}$/i.test(code);

const sizeOf = (line: StocktakeLine) => boardSize(line.partNo, line.width16ths, line.length16ths);

/** Two numbers with only a space between: a size typed without its x ("48 80", not "48 1/2"). */
const BARE_SIZE = /^\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/;

/** The lines with the typed text in their number, size, description, customer or their number. */
const linesLike = (lines: ReadonlyArray<StocktakeLine>, typed: string) => {
  if (typed.trim().length < 2) return [];
  const found = sizedFinder(typed.replace(BARE_SIZE, "$1 x $2"));
  return lines.filter((l) =>
    [l.partNo, sizeOf(l), l.description, l.customerRef, l.customerCode, l.customerName].some(
      (text) => text != null && found(text),
    ),
  );
};

/** `lines` from the one after line `id` round to it: where somebody working down the list goes on. */
const goingOnFrom = (
  lines: ReadonlyArray<StocktakeLine>,
  all: ReadonlyArray<StocktakeLine>,
  id: number | null,
) => {
  const place = new Map(all.map((l, at) => [l.id, at]));
  const from = id === null ? undefined : place.get(id);
  if (from === undefined) return lines;
  const after = (l: StocktakeLine) => (place.get(l.id) ?? 0) > from;
  return [...lines.filter(after), ...lines.filter((l) => !after(l))];
};

const isQuestion = (count: QueuedCount) =>
  count.state.tag === "where" || count.state.tag === "asking" || count.state.tag === "elsewhere";

/** Clear of the page's own bar, which stays on top of what scrolls under it. */
const belowHeader = "scroll-mt-[calc(var(--app-header-h)+0.5rem)]";

function CountView({ stocktake }: { readonly stocktake: StocktakeDetail }) {
  const { queue, counts } = useCountQueue(stocktake.id);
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
  const [pickedId, setPickedId] = useState<number | null>(null);
  /** The line tapped in the list, for as long as its number is what the box holds. */
  const picked = stocktake.lines.find((l) => l.id === pickedId && l.partNo === code);
  const lineId = picked?.id ?? null;
  const trimmed = code.trim();
  // A quantity is of what it was typed for: another part or pallet in the box has none yet.
  const counting = lineId ?? code;
  const [typed, setTyped] = useState<{ readonly of: string | number; readonly text: string }>();
  const quantity = typed?.of === counting ? typed.text : "";
  const setQuantity = (text: string) => setTyped({ of: counting, text });
  const [error, setError] = useState<string | null>(null);
  const [showCounts, setShowCounts] = useState(false);
  /** The last line tapped in the list and counted: the list goes on from there. */
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  /** What was being typed when a question came up was cleared. */
  const [interrupted, setInterrupted] = useState(false);
  const noticesRef = useRef<HTMLDivElement>(null);
  const sure = useSure();

  // One question at a time, in the order the counts were typed.
  const questions = counts.filter(isQuestion);
  const question = questions[0];
  const typing = code.trim() !== "" || lineId !== null || quantity !== "";
  if (question !== undefined && typing) {
    // Half of a number stays nowhere: the rest of it would be typed at the question, and lost.
    setCode("");
    setPickedId(null);
    setQuantity("");
    setInterrupted(true);
  }
  const asking = question !== undefined;
  const asked = useRef(false);
  useEffect(() => {
    // Answered: on to the next count.
    if (asked.current && !asking) {
      setInterrupted(false);
      codeRef.current?.focus();
    }
    asked.current = asking;
  }, [asking]);

  // What became of a count is brought into view as it appears: a phone's keyboard leaves little
  // more than the box being typed in on the screen.
  const news = counts
    .filter((c) => c.unsure || c.state.tag === "saved" || c.state.tag === "refused")
    // Sending it again without an answer is no news.
    .map((c) => `${c.id} ${c.unsure ? "unsure" : c.state.tag}`)
    .at(-1);
  useEffect(() => {
    if (news !== undefined && !asking) noticesRef.current?.scrollIntoView({ block: "nearest" });
  }, [news, asking]);

  const canCount = useAccess().canCall("recordStocktakeCount");

  useEffect(() => codeRef.current?.focus(), []);

  // A scan is what is counted, or where, and never how many: the count is typed.
  useTakesScans((scanned, into) => {
    if (into === "words" || !canCount || stocktake.status !== "counting" || asking) return null;
    return () => {
      // As the box has it: what a scan typed in it has just been taken out again.
      const count = qtyRef.current?.value.trim() ?? "";
      if (count !== "") {
        const what = picked ? picked.partNo : trimmed;
        setError(
          `Add the count of ${count}${what === "" ? "" : ` for ${what}`} first, then scan ${scanned} again.`,
        );
        return;
      }
      setError(null);
      const same = (text: string) => text.replace(/\s+/g, "").toUpperCase();
      const bay = locations.find((l) => same(l) === same(scanned));
      if (bay !== undefined && !stocktake.lines.some((l) => same(l.partNo) === same(scanned))) {
        setLocation(bay);
        return `Counting at ${bay}`;
      }
      setPickedId(null);
      setCode(scanned);
      qtyRef.current?.focus();
      return `Counting ${scanned}`;
    };
  });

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
        <NotSaved
          counts={counts.map((count) =>
            isQuestion(count)
              ? { ...count, state: { tag: "refused", why: "Its question was never answered." } }
              : count,
          )}
          onDrop={(id) => queue?.drop(id)}
        />
        <BackLink id={stocktake.id} />
      </main>
    );
  }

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
  const offered =
    alike.length > 0 ? alike : goingOnFrom(uncountedHere, stocktake.lines, lastPicked);

  const reset = () => {
    setCode("");
    setPickedId(null);
    setQuantity("");
    codeRef.current?.focus();
  };

  const submit = () => {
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
    if (!sure.ask(surprising(value, match?.bookQty ?? 0, (n) => `the ${n} the books have`))) {
      return;
    }
    const entry: CountEntry = {
      code: picked ? picked.partNo : trimmed,
      lineId,
      quantity: value,
      here: location,
    };
    // Taken out of the boxes at once: the next one is typed while this one saves.
    reset();
    if (lineId !== null) setLastPicked(lineId);
    if (lineId !== null) return queue?.add(entry);
    if (isPallet) {
      // The server knows where the books have the pallet: it asks when that isn't here.
      return queue?.add(
        location === null ? entry : { ...entry, elsewhere: { at: location, act: "ask" } },
      );
    }
    if (location !== null && (matches.length === 0 || match?.locationCode === location)) {
      return queue?.add({ ...entry, locationCode: location });
    }
    if (location === null && match) return queue?.add({ ...entry, lineId: match.id });
    queue?.add(entry, "where");
  };

  /** Back to the box that was being typed in, after what is in it. */
  const carryOn = () => {
    const box = trimmed === "" && lineId === null ? codeRef.current : qtyRef.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  };
  const drop = (id: string) => {
    queue?.drop(id);
    carryOn();
  };

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Count · stocktake {stocktake.id}</h1>
        <p className="text-muted-foreground text-sm">
          {stocktake.description} · {qty(stocktake.countedLines)} of {qty(stocktake.lineCount)}{" "}
          lines counted
        </p>
      </div>
      <BackLink id={stocktake.id} />
    </header>
  );
  const notices = (
    <>
      <NotSaved counts={counts} onDrop={drop} />
      <Sending counts={counts} onRetry={() => void queue?.run()} />
      <Saved counts={counts} />
    </>
  );

  // In place of the boxes and the list: the next count waits until this one is settled.
  if (question !== undefined) {
    return (
      <main className="mx-auto w-full max-w-2xl space-y-5 px-4 py-5">
        {header}
        <QuestionPanel
          key={question.id}
          count={question}
          lines={stocktake.lines}
          locations={locations}
          after={
            <>
              {interrupted && (
                <p>The next count you had started is cleared: enter it again after this.</p>
              )}
              {questions.length > 1 && (
                <p>
                  {qty(questions.length - 1)} more{" "}
                  {questions.length === 2 ? "count has a question" : "counts have questions"} after
                  this one.
                </p>
              )}
            </>
          }
          onAnswer={(next) => queue?.answer(question.id, next)}
          onDrop={() => queue?.drop(question.id)}
        />
        {notices}
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-2xl space-y-5 px-4 py-5">
      {header}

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

      {/* Above the boxes: under them a phone's keyboard covers it. */}
      <div ref={noticesRef} className={cn("space-y-3 empty:hidden", belowHeader)}>
        {notices}
      </div>

      <form
        // The next part is scanned while this count saves.
        data-next-at-once=""
        className="bg-card space-y-4 rounded-xl border p-4"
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
              {...scanTarget}
              ref={codeRef}
              value={code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="Scan or type"
              className="h-14 pl-12 font-mono text-2xl md:text-2xl"
              onChange={(event) => {
                setCode(event.target.value);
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
                } · ${match.locationCode} · book ${qty(match.bookQty)} ${countWord(match.unitCode, match.bookQty)}${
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
          {match && match.counts > 0 && (
            <Button
              type="button"
              variant="outline"
              className="h-11 justify-self-start"
              onClick={() => setShowCounts(true)}
            >
              See or correct {match.counts === 1 ? "its count" : `its ${qty(match.counts)} counts`}
            </Button>
          )}
          {match && showCounts && (
            <LineCountsDialog
              line={match}
              stocktakeId={stocktake.id}
              canChange
              touch
              onClose={() => setShowCounts(false)}
            />
          )}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="count-quantity" className="text-base">
            Quantity counted
          </Label>
          {/* Beside the box, so a phone's keyboard, which has no Enter among its numbers, never
              covers it. */}
          <div className="flex gap-3">
            <Input
              id="count-quantity"
              ref={qtyRef}
              value={quantity}
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              placeholder="0"
              className="h-14 min-w-0 flex-1 text-right text-2xl tabular-nums md:text-2xl"
              onFocus={(event) => event.target.select()}
              onChange={(event) => setQuantity(event.target.value)}
            />
            <Button type="submit" size="lg" className="h-14 px-5 text-lg sm:min-w-48">
              <CheckIcon className="size-5" />
              Add count
            </Button>
          </div>
        </div>
        <Refusal message={error} />
        {sure.notice}
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-11 w-full text-base"
          onClick={() => {
            setError(null);
            sure.ask(null);
            reset();
          }}
        >
          Clear
        </Button>
      </form>

      {offered.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">
            {alike.length > 0 ? `Lines like “${trimmed}”` : "Still to count"}
            {location === null ? "" : ` at ${location}`} ({qty(offered.length)})
          </h2>
          {alike.length === 0 && lastPicked !== null && (
            <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
              Going on from the line you counted last.
              <Button
                type="button"
                variant="link"
                className="h-11 px-1"
                onClick={() => setLastPicked(null)}
              >
                Start from the top
              </Button>
            </p>
          )}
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
                    setPickedId(line.id);
                    setCode(line.partNo);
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
                    book {qty(line.bookQty)} {countWord(line.unitCode, line.bookQty)}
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
              canChange
              touch
              empty="You have not counted anything yet."
            />
          )}
        </QueryView>
      </section>
    </main>
  );
}

/** A count in words, as it was typed: "104 × ZZ-PART-1". */
const named = ({ entry }: QueuedCount) => `${qty(entry.quantity)} × ${entry.code}`;

/** Counts refused by the server. Each stays until somebody has seen it. */
function NotSaved({
  counts,
  onDrop,
}: {
  readonly counts: ReadonlyArray<QueuedCount>;
  readonly onDrop: (id: string) => void;
}) {
  return counts.map((count) =>
    count.state.tag !== "refused" ? null : (
      <div
        key={count.id}
        role="alert"
        className="bg-critical-soft text-critical-ink flex items-center justify-between gap-3 rounded-xl p-4"
      >
        <p>
          <span className="font-semibold">Not saved: {named(count)}.</span> {count.state.why}
        </p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="text-foreground h-11 shrink-0"
          aria-label={`OK, ${named(count)} is not saved`}
          onClick={() => onDrop(count.id)}
        >
          OK
        </Button>
      </div>
    ),
  );
}

/** What is on its way, and what has had no answer. */
function Sending({
  counts,
  onRetry,
}: {
  readonly counts: ReadonlyArray<QueuedCount>;
  readonly onRetry: () => void;
}) {
  const going = unsavedCounts(counts).filter((c) =>
    ["waiting", "sending", "lost"].includes(c.state.tag),
  );
  const unsure = going.find((c) => c.unsure);
  if (going.length === 0) return null;
  const behind = going.filter((c) => c !== unsure);
  const list = (some: ReadonlyArray<QueuedCount>) =>
    `${some.slice(0, 4).map(named).join(", ")}${some.length > 4 ? ` and ${qty(some.length - 4)} more` : ""}`;
  if (!unsure) {
    return (
      <p aria-live="polite" className="text-muted-foreground flex items-center gap-2 px-1">
        <Loader2Icon className="size-4 shrink-0 animate-spin" />
        Saving {list(going)}
      </p>
    );
  }
  return (
    <section
      aria-label="Waiting for the connection"
      aria-live="polite"
      className="bg-warning-soft text-warning-ink space-y-2 rounded-xl p-4"
    >
      <p className="flex items-center gap-2 text-lg font-semibold">
        <WifiOffIcon className="size-5 shrink-0" />
        No answer yet for {named(unsure)}
      </p>
      <p>
        The server couldn't be reached, so it may be saved or not. It is sent again by itself and
        counts once: don't enter it again.
        {behind.length > 0 && ` Waiting behind it: ${list(behind)}.`} You can carry on counting.
      </p>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="text-foreground h-11"
        onClick={onRetry}
      >
        Try now
      </Button>
    </section>
  );
}

/** The last counts saved, the newest one large: what was saved, not what was typed last. */
function Saved({ counts }: { readonly counts: ReadonlyArray<QueuedCount> }) {
  const saved = counts
    .flatMap(({ id, entry, state }) => (state.tag === "saved" ? [{ id, entry, ...state }] : []))
    .toReversed();
  const [last, ...earlier] = saved;
  if (!last) return null;
  const what = ({ entry, result: { line } }: typeof last) =>
    `Counted ${qty(entry.quantity)} × ${line.partNo} at ${line.locationCode}${
      entry.lineId === null && entry.code.toUpperCase() !== line.partNo.toUpperCase()
        ? ` (${entry.code})`
        : ""
    }`;
  const { line } = last.result;
  return (
    <div
      role="status"
      className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
    >
      <p className="font-semibold sm:text-lg">{what(last)}</p>
      <p className="text-sm">
        Line total {qty(line.countedQty)} · book {qty(line.bookQty)}
        {line.currentQty === line.bookQty ? "" : ` · stock now ${qty(line.currentQty)}`}
        {line.variance !== null && line.variance !== 0
          ? ` · ${line.variance > 0 ? "+" : ""}${qty(line.variance)}`
          : ""}
        {last.late && " · saved once, now that the connection is back"}
      </p>
      {earlier.length > 0 && (
        <p className="mt-1 truncate text-sm opacity-80">
          Before that: {earlier.map(what).join("; ")}
        </p>
      )}
    </div>
  );
}

/** How long a question's buttons wait: it may appear under a finger on its way to Add count. */
const SETTLE_MS = 500;

/**
 * Asks before a count that would put stock in twice: a part at a location it isn't listed at,
 * or something counted before. It stands in place of the boxes, so the next count can't start
 * until it is answered.
 */
function QuestionPanel({
  count,
  lines,
  locations,
  after,
  onAnswer,
  onDrop,
}: {
  readonly count: QueuedCount;
  readonly lines: ReadonlyArray<StocktakeLine>;
  readonly locations: ReadonlyArray<string>;
  /** Said under the answers. */
  readonly after: ReactNode;
  readonly onAnswer: (next: Partial<CountEntry>) => void;
  readonly onDrop: () => void;
}) {
  const { entry, state } = count;
  if (state.tag === "asking") {
    return (
      <AgainQuestion
        // Asked again when somebody else counted it meanwhile.
        key={state.earlier.earlier.map((c) => c.id).join()}
        count={count}
        asked={state.earlier}
        after={after}
        onAnswer={onAnswer}
        onDrop={onDrop}
      />
    );
  }
  if (state.tag === "elsewhere") {
    const { palletId, partNo, locationCode, quantity, at, canLeave } = state.pallet;
    return (
      <Question
        title={`Pallet P${palletId} is at ${locationCode} on the books, not at ${at}`}
        quantity={entry.quantity}
        after={after}
        answers={[
          {
            label: `It is here: move it to ${at} and count it`,
            pick: () => onAnswer({ elsewhere: { at, act: "move" } }),
          },
          ...(canLeave
            ? [
                {
                  label: `It is at ${locationCode}: count it there`,
                  pick: () => onAnswer({ elsewhere: { at, act: "leave" } }),
                },
              ]
            : []),
        ]}
        onDrop={onDrop}
      >
        <p>
          The books have {qty(quantity)} of {partNo} on it. Moving it is recorded as a move, not as
          stock lost at {locationCode} and found at {at}.
        </p>
      </Question>
    );
  }
  if (state.tag !== "where") return null;
  const listed = lines.filter((l) => l.partNo.toUpperCase() === entry.code.toUpperCase());
  const others = (entry.here === null ? locations : [entry.here]).filter(
    (l) => !listed.some((m) => m.locationCode === l),
  );
  return (
    <Question
      title={`Where did you count ${named(count)}?`}
      quantity={entry.quantity}
      after={after}
      answers={[
        ...listed.map((l) => ({
          label: `${l.locationCode} · book ${qty(l.bookQty)}${l.countedQty === null ? "" : ` · counted so far ${qty(l.countedQty)}`}`,
          pick: () => onAnswer({ lineId: l.id }),
        })),
        ...others.map((l) => ({
          label: listed.length > 0 ? `${l}: it is there too` : l,
          pick: () => onAnswer({ locationCode: l, foundHere: true }),
        })),
      ]}
      onDrop={onDrop}
    >
      <p>
        {listed.length > 0
          ? `The books have it at ${listed.map((l) => l.locationCode).join(", ")}.`
          : "It isn't on the count list, so it is added as stock found."}
      </p>
    </Question>
  );
}

/** What was counted has a count already: who counted how many and when, and what to do. */
function AgainQuestion({
  count,
  asked,
  after,
  onAnswer,
  onDrop,
}: {
  readonly count: QueuedCount;
  readonly asked: AlreadyCounted;
  readonly after: ReactNode;
  readonly onAnswer: (next: Partial<CountEntry>) => void;
  readonly onDrop: () => void;
}) {
  const { entry } = count;
  const { palletId, partNo, locationCode, earlier } = asked;
  const total = earlier.reduce((sum, c) => sum + c.quantity, 0);
  const samePallet = palletId !== null && earlier.every((c) => c.palletId === palletId);
  const byPallet = palletId === null && earlier.some((c) => c.palletId !== null);
  const countsSeen = earlier.map((c) => c.id);
  return (
    <Question
      title={
        samePallet
          ? `Pallet P${palletId} is already counted`
          : palletId !== null
            ? `${partNo} is already counted by part number, and P${palletId} is one of its pallets`
            : `${partNo} at ${locationCode} is already counted`
      }
      quantity={entry.quantity}
      after={after}
      answers={[
        {
          label: `Replace ${qty(total)} with ${qty(entry.quantity)}`,
          pick: () => onAnswer({ ifCounted: "replace", countsSeen }),
        },
        {
          label: `Add ${qty(entry.quantity)} more (${
            samePallet
              ? `the pallet holds ${qty(total + entry.quantity)}`
              : byPallet || palletId !== null
                ? "another pallet"
                : "another place"
          })`,
          pick: () => onAnswer({ ifCounted: "add", countsSeen }),
        },
      ]}
      onDrop={onDrop}
    >
      <ul className="list-disc pl-5">
        {earlier.slice(0, 6).map((c) => (
          <li key={c.id}>
            {qty(c.quantity)}
            {c.palletId !== null && !samePallet ? ` on P${c.palletId}` : ""}
            {c.countedBy ? ` by ${c.countedBy}` : ""}, {dateTime(c.countedAt)}
          </li>
        ))}
        {earlier.length > 6 && <li>and {qty(earlier.length - 6)} more</li>}
      </ul>
      {samePallet && <p>It holds {partNo}.</p>}
    </Question>
  );
}

function Question({
  title,
  quantity,
  children,
  answers,
  after,
  onDrop,
}: {
  readonly title: string;
  /** What was counted: not saved while this is asked. */
  readonly quantity: number;
  readonly children: ReactNode;
  readonly answers: ReadonlyArray<{ readonly label: string; readonly pick: () => void }>;
  readonly after: ReactNode;
  readonly onDrop: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [settled, setSettled] = useState(false);
  const [ignored, setIgnored] = useState(false);
  useTakesScans(() => () => setIgnored(true));
  useEffect(() => {
    // Out of the boxes, so a phone puts its keyboard away, and in view.
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "start" });
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea")) return;
      if (event.key.length === 1 && event.key !== " ") setIgnored(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      aria-live="assertive"
      className={cn(
        "bg-warning-soft text-warning-ink space-y-3 rounded-xl p-4 outline-none",
        belowHeader,
      )}
    >
      <div className="space-y-1">
        <p className="text-lg leading-tight font-bold">
          Your count of {qty(quantity)} is NOT saved yet.
        </p>
        <h2 className="font-semibold">{title}</h2>
      </div>
      <div className="space-y-1 text-sm">{children}</div>
      {ignored && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg p-3 font-semibold">
          Answer this first. What you scan or type now is not counted.
        </p>
      )}
      <div className="text-foreground space-y-2">
        {answers.map(({ label, pick }) => (
          <Button
            key={label}
            type="button"
            size="lg"
            variant="outline"
            disabled={!settled}
            className="h-auto min-h-14 w-full justify-start py-2 text-left text-base whitespace-normal"
            onClick={pick}
          >
            {label}
          </Button>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="lg"
        disabled={!settled}
        className="h-12 w-full"
        onClick={onDrop}
      >
        Don't save this count
      </Button>
      <div className="space-y-1 text-sm empty:hidden">{after}</div>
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
