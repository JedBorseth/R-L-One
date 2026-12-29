import { useAtomSet } from "@effect/atom-react";
import type { Code, StocktakeDetail, StocktakeLine } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ArrowLeftIcon, CheckIcon, ScanBarcodeIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DetailPageSkeleton, QueryView } from "@/components/query-view";
import { FormAlert } from "@/components/stock/form-alert";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { CountsTable, parseStocktakeId, StocktakeNotFound } from "@/components/stock/stocktake";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { qty } from "@/lib/format";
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
  const [location, setLocation] = useState<string>(locations[0] ?? "WHSE");
  const [code, setCode] = useState("");
  const [lineId, setLineId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [saving, setSaving] = useState(false);

  const canCount = useAccess().canCall("recordStocktakeCount");

  useEffect(() => codeRef.current?.focus(), []);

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
  const uncountedHere = stocktake.lines.filter(
    (l) => l.locationCode === location && l.countedQty === null,
  );

  const reset = () => {
    setCode("");
    setLineId(null);
    setQuantity("");
    codeRef.current?.focus();
  };

  const submit = async () => {
    setError(null);
    const value = Number(quantity);
    if (lineId === null && trimmed === "") {
      setError("Scan or type a part or pallet number.");
      codeRef.current?.focus();
      return;
    }
    if (quantity.trim() === "" || !Number.isFinite(value) || value < 0) {
      setError("Enter the quantity counted.");
      qtyRef.current?.focus();
      return;
    }
    setSaving(true);
    const exit = await record({
      payload: {
        stocktakeId: stocktake.id,
        quantity: value,
        ...(lineId !== null ? { lineId } : { code: trimmed }),
        ...(lineId === null && !isPalletCode(trimmed)
          ? { locationCode: location as typeof Code.Type }
          : {}),
      },
      reactivityKeys: [stocktakeKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      setFlash({
        partNo: exit.value.line.partNo,
        locationCode: exit.value.line.locationCode,
        quantity: value,
        line: exit.value.line,
      });
      reset();
    } else {
      setError(mutationErrorMessage(exit.cause));
      codeRef.current?.focus();
      codeRef.current?.select();
    }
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

      <form
        className="bg-card space-y-4 rounded-xl border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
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
              onChange={(event) => {
                setLineId(null);
                setCode(event.target.value);
              }}
              onKeyDown={(event) => {
                // A scanner ends its code with Enter: move on to the quantity.
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (code.trim() !== "" || lineId !== null) qtyRef.current?.focus();
                }
              }}
            />
          </div>
          <p className="text-muted-foreground min-h-5 text-sm" aria-live="polite">
            {match
              ? `${match.description || match.partNo}${
                  match.customerRef === null ? "" : ` · ${match.customerRef}`
                } · ${match.locationCode} · book ${qty(match.bookQty)} ${match.unitCode}${
                  match.countedQty === null ? "" : ` · counted so far ${qty(match.countedQty)}`
                }`
              : trimmed !== "" && isPalletCode(trimmed)
                ? "Pallet number: counts against the pallet's part and location."
                : trimmed !== ""
                  ? "Not on the list here: saving adds it as stock found."
                  : ""}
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
            onClick={reset}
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

      {uncountedHere.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">
            Still to count at {location} ({qty(uncountedHere.length)})
          </h2>
          <ul className="divide-y rounded-xl border">
            {uncountedHere.slice(0, 50).map((line) => (
              <li key={line.id}>
                <button
                  type="button"
                  className={cn(
                    "hover:bg-muted flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left",
                    lineId === line.id && "bg-muted",
                  )}
                  onClick={() => {
                    setLineId(line.id);
                    setCode("");
                    qtyRef.current?.focus();
                  }}
                >
                  <span className="min-w-0">
                    <span className="block font-mono font-medium">{line.partNo}</span>
                    <span className="text-muted-foreground block truncate text-sm">
                      {line.description}
                      {line.customerRef !== null && ` · ${line.customerRef}`}
                    </span>
                  </span>
                  <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
                    book {qty(line.bookQty)} {line.unitCode}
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
