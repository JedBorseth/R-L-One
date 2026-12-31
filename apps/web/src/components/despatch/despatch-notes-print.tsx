import { useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, Loader2Icon, PrinterIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { rowsSoFar } from "@/lib/format";
import type { FetchAll } from "@/lib/paged-list";
import { despatchAtom } from "@/rpc/despatch";
import { bolsFileName, printableBols } from "./bol-copy";
import { BolsPdfView, useBolsPdfInput } from "./pdf/bol-pdf-view";

/**
 * Several BOLs in one print run, one PDF with each starting a new page
 * (`/despatches/print?nos=1001,1002`): the old system's Batch Reprint on its Despatch History
 * (`SOPe018`). Printing records nothing, and a BOL saved as blind prints blind here too.
 */

/** At most this many BOLs in one print run. */
export const MAX_BOLS = 100;

/** "1001,1002" → [1001, 1002]: positive whole numbers, no repeats, in the order given. */
export const parseDespatchNos = (raw: unknown): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,]+/);
  const out: Array<number> = [];
  for (const p of parts) {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
};

const bolCount = (n: number) => `${n} ${n === 1 ? "BOL" : "BOLs"}`;

function BackToBols() {
  return (
    <Link
      to="/despatches"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      BOLs
    </Link>
  );
}

/**
 * Opens the print run for the BOLs a list shows, lowest number first, or as given with `asGiven`
 * (trips, stop by stop). Greyed out, with why, when the run would be refused: more than `MAX_BOLS`. A list with more to load passes
 * `fetchAll`, and a click fetches the rest first, so no BOL is missed.
 */
export function PrintBolsButton({
  despatchNos,
  fetchAll,
  asGiven = false,
}: {
  readonly despatchNos: ReadonlyArray<number>;
  readonly asGiven?: boolean;
  readonly fetchAll?: FetchAll<number>;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [fetched, setFetched] = useState<number | null>(null);
  const inOrder = (all: ReadonlyArray<number>) =>
    [...new Set(all)].sort((a, b) => (asGiven ? 0 : a - b));
  const nos = inOrder(despatchNos);
  const tooMany = `One run prints ${MAX_BOLS} BOLs at most: narrow the list down.`;
  const why = nos.length > MAX_BOLS ? tooMany : null;
  if (nos.length === 0 || why !== null) {
    return (
      <span title={why ?? undefined}>
        <Button variant="outline" disabled aria-label={why ? `Print BOLs: ${why}` : undefined}>
          <PrinterIcon />
          Print BOLs
        </Button>
      </span>
    );
  }
  if (fetchAll) {
    const printAll = async () => {
      setBusy(true);
      try {
        const every = inOrder(await fetchAll(setFetched));
        if (every.length > MAX_BOLS) toast.error(tooMany);
        else await navigate({ to: "/despatches/print", search: { nos: every.join(",") } });
      } catch {
        toast.error("Couldn't load every BOL to print. Try again.");
      } finally {
        setBusy(false);
        setFetched(null);
      }
    };
    return (
      <Button
        variant="outline"
        className="tabular-nums"
        disabled={busy}
        onClick={() => void printAll()}
      >
        {busy ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
        {fetched === null ? "Print BOLs" : `Loading… ${rowsSoFar(fetched)}`}
      </Button>
    );
  }
  return (
    <Button variant="outline" asChild>
      <Link to="/despatches/print" search={{ nos: nos.join(",") }}>
        <PrinterIcon />
        Print {bolCount(nos.length)}
      </Link>
    </Button>
  );
}

export function DespatchNotesPrint({
  despatchNos,
}: {
  readonly despatchNos: ReadonlyArray<number>;
}) {
  const tooMany = despatchNos.length > MAX_BOLS;
  const key = tooMany ? "" : despatchNos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ no: n, result: get(despatchAtom(n)) })));
  }, [key]);
  const results = useAtomValue(atom);
  // Every BOL once all have loaded, else null; a cancelled one shipped nothing and never prints.
  const loaded = useMemo(() => {
    const all = results.flatMap((r) =>
      AsyncResult.isSuccess(r.result) ? [r.result.value as DespatchDetail] : [],
    );
    return all.length === results.length ? all : null;
  }, [results]);
  const printable = useMemo(() => (loaded === null ? null : printableBols(loaded)), [loaded]);
  const input = useBolsPdfInput(printable !== null && printable.length > 0 ? printable : null);
  const back = <BackToBols />;
  const title = `${bolCount(despatchNos.length)} to print`;

  if (despatchNos.length === 0) {
    return (
      <PrintShell title="Print BOLs" back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={[
            "No BOL numbers were given. Search the BOLs screen for them, then press Print BOLs.",
          ]}
        />
      </PrintShell>
    );
  }
  if (tooMany) {
    return (
      <PrintShell title="Print BOLs" back={back}>
        <PrintNotice
          title="Too many to print at once"
          reasons={[
            `${despatchNos.length} BOLs were picked and one run prints ${MAX_BOLS} at most. Narrow the list down.`,
          ]}
        />
      </PrintShell>
    );
  }
  const failed = results.find((r) => AsyncResult.isFailure(r.result));
  if (failed) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Can't print"
          reasons={[`BOL ${failed.no} was not found, or couldn't be loaded.`]}
        />
      </PrintShell>
    );
  }
  if (loaded === null || printable === null) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const cancelled = loaded.filter((d) => d.status === "cancelled").map((d) => d.despatchNo);
  if (printable.length === 0) {
    return (
      <PrintShell title="Print BOLs" back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={["Every BOL picked is cancelled: nothing was shipped on them."]}
        />
      </PrintShell>
    );
  }
  return (
    <BolsPdfView
      input={input}
      title={`${bolCount(printable.length)} to print`}
      back={back}
      fileName={bolsFileName(printable)}
      printLabel={`Print ${bolCount(printable.length)}`}
    >
      {cancelled.length > 0 && (
        <p className="text-muted-foreground text-sm" data-testid="cancelled-left-out">
          Left out, cancelled: {cancelled.map((no) => `BOL ${no}`).join(", ")}.
        </p>
      )}
    </BolsPdfView>
  );
}
