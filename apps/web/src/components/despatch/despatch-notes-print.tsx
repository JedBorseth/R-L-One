import { useAtomValue } from "@effect/atom-react";
import type { DespatchDetail } from "@rl-one/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, Loader2Icon, PrinterIcon } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { despatchAtom } from "@/rpc/despatch";
import { companySettingsAtom } from "@/rpc/invoices";
import { DespatchNoteDocument } from "./despatch-note-document";

/**
 * Several BOLs in one print run, one after the other, each starting a new page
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
 * Opens the print run for the BOLs a list shows, lowest number first. Greyed out, with why,
 * when the run would be refused: more than `MAX_BOLS`. A list with more to load passes
 * `fetchAll`, and a click fetches the rest first, so no BOL is missed.
 */
export function PrintBolsButton({
  despatchNos,
  fetchAll,
}: {
  readonly despatchNos: ReadonlyArray<number>;
  readonly fetchAll?: () => Promise<ReadonlyArray<number>>;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const inOrder = (all: ReadonlyArray<number>) => [...new Set(all)].sort((a, b) => a - b);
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
        const every = inOrder(await fetchAll());
        if (every.length > MAX_BOLS) toast.error(tooMany);
        else await navigate({ to: "/despatches/print", search: { nos: every.join(",") } });
      } catch {
        toast.error("Couldn't load every BOL to print. Try again.");
      } finally {
        setBusy(false);
      }
    };
    return (
      <Button variant="outline" disabled={busy} onClick={() => void printAll()}>
        {busy ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
        Print BOLs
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
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const tooMany = despatchNos.length > MAX_BOLS;
  const key = tooMany ? "" : despatchNos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ no: n, result: get(despatchAtom(n)) })));
  }, [key]);
  const results = useAtomValue(atom);
  const back = <BackToBols />;
  const title = `${bolCount(despatchNos.length)} to print`;

  if (despatchNos.length === 0) {
    return (
      <PrintShell title="Print BOLs" back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={["No BOL numbers were given. Pick them on the BOLs screen, By shipped line."]}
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
  const loaded = results.flatMap((r) =>
    AsyncResult.isSuccess(r.result) ? [r.result.value as DespatchDetail] : [],
  );
  if (loaded.length < results.length) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  // A cancelled BOL shipped nothing, so it never prints (as its own print page refuses it).
  const printable = loaded.filter((d) => d.status !== "cancelled");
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
    <PrintShell
      title={`${bolCount(printable.length)} to print`}
      back={back}
      fileName={
        printable.length === 1
          ? `BOL ${printable[0]?.despatchNo}`
          : `${printable.length} BOLs ${printable[0]?.despatchNo}-${printable[printable.length - 1]?.despatchNo}`
      }
      actions={<PrintButton label={`Print ${bolCount(printable.length)}`} />}
    >
      {cancelled.length > 0 && (
        <p className="text-muted-foreground text-sm print:hidden" data-testid="cancelled-left-out">
          Left out, cancelled: {cancelled.map((no) => `BOL ${no}`).join(", ")}.
        </p>
      )}
      {printable.map((despatch, i) => (
        <Fragment key={despatch.despatchNo}>
          <DespatchNoteDocument despatch={despatch} company={company} />
          {i < printable.length - 1 && <div className="print-page-break" />}
        </Fragment>
      ))}
    </PrintShell>
  );
}
