import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PdfPrintPage, useMadePdf } from "@/components/pdf/pdf-view";
import type { MachineJobsPrint } from "@/components/pdf/report/production-lists";
import { NoDocument } from "@/components/print/no-document";
import { Button } from "@/components/ui/button";
import { date, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { machineJobsQuery, machinesAtom } from "@/rpc/production";

/**
 * One machine's outstanding jobs on paper (OrderlineBOX PCKt036, Jobs By Machine, `Print`):
 * every step planned on or before a day and not yet done, however far back, in plan order.
 * The work-to list (`/planning/work-to`) is one day only and leaves the overdue steps out.
 */

const printSearch = searchParams({
  /** The machine's code. */
  machine: string,
  /** Steps planned on or before this day; omitted, today. */
  through: day,
});

export const Route = createFileRoute("/_staff/bookings_/print")({
  validateSearch: printSearch,
  component: MachineJobsPrintPage,
});

const isMachineCode = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Z0-9]{1,6}$/.test(value);

function MachineJobsPrintPage() {
  const search = Route.useSearch();
  const through = (search.through ?? todayIso()) as IsoDate;
  const machine = search.machine?.trim().toUpperCase();
  const back = (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/bookings" search={machine ? { machine, through } : {}}>
        <ArrowLeftIcon />
        Bookings
      </Link>
    </Button>
  );
  if (!isMachineCode(machine)) {
    return (
      <NoDocument
        title="Outstanding jobs"
        back={back}
        heading="No machine chosen"
        why="Pick a machine on Bookings, then press Print."
      />
    );
  }
  const page = { title: `Outstanding on ${machine}`, back };
  return (
    <ClientOnly fallback={<NoDocument {...page} />}>
      <MachineJobsDocument machine={machine} through={through} page={page} />
    </ClientOnly>
  );
}

/** The list as a PDF (landscape, headers on every page), with Download PDF and Print. */
function MachineJobsDocument({
  machine,
  through,
  page,
}: {
  readonly machine: string;
  readonly through: IsoDate;
  readonly page: { readonly title: string; readonly back: ReactNode };
}) {
  const jobs = useAtomValue(machineJobsQuery(machine, through));
  const machines = useAtomValue(machinesAtom);
  const rows = AsyncResult.isSuccess(jobs) ? jobs.value : null;
  // The machine's name waits for the machine list, so the PDF is made once.
  const loading = rows === null || AsyncResult.isInitial(machines);
  const description =
    (AsyncResult.isSuccess(machines) &&
      machines.value.find((m) => m.code === machine)?.description) ||
    "";
  const today = todayIso();
  // Made again only when what it prints changes, not on every render.
  const print = useMemo(
    () => (loading || rows.length === 0 ? null : { machine, description, through, today, rows }),
    [loading, machine, description, through, today, rows],
  );
  const pdf = useMadePdf(print, makeMachineJobsPdf);
  if (AsyncResult.isFailure(jobs)) {
    return (
      <NoDocument
        {...page}
        heading="Couldn't load the list"
        why={`Check that ${machine} is a machine's code, or reload the page to try again.`}
      />
    );
  }
  if (loading) return <NoDocument {...page} />;
  if (print === null) {
    return (
      <NoDocument
        {...page}
        heading="Nothing to print"
        why={`Nothing is outstanding on ${machine} through ${date(through)}.`}
      />
    );
  }
  return (
    <PdfPrintPage
      {...page}
      pdf={pdf}
      fileName={`outstanding-${machine}-${through}`}
      frameTitle={`${machine} outstanding jobs PDF`}
    />
  );
}

const makeMachineJobsPdf = async (print: MachineJobsPrint) => {
  const { renderMachineJobsPdf } = await import("@/components/pdf/report/render");
  return renderMachineJobsPdf(print);
};
