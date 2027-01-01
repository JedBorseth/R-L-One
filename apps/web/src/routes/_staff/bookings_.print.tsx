import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PdfPrintPage, useMadePdf } from "@/components/pdf/pdf-view";
import type { MachineJobsPrint } from "@/components/pdf/report/production-lists";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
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

const isIsoDate = (value: string | undefined): value is string =>
  value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);

const isMachineCode = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Z0-9]{1,6}$/.test(value);

function BackToBookings({
  machine,
  through,
}: {
  readonly machine: string | undefined;
  readonly through: string;
}) {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/bookings" search={machine ? { machine, through } : {}}>
        <ArrowLeftIcon />
        Bookings
      </Link>
    </Button>
  );
}

function MachineJobsPrintPage() {
  const search = Route.useSearch();
  const through = (isIsoDate(search.through) ? search.through : todayIso()) as IsoDate;
  const machine = search.machine?.trim().toUpperCase();
  const back = <BackToBookings machine={machine} through={through} />;
  if (!isMachineCode(machine)) {
    return (
      <PrintShell title="Outstanding jobs" back={back}>
        <PrintNotice
          title="No machine chosen"
          reasons={["Pick a machine on Bookings, then press Print."]}
        />
      </PrintShell>
    );
  }
  const title = `Outstanding on ${machine}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={back}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <MachineJobsDocument machine={machine} through={through} title={title} back={back} />
    </ClientOnly>
  );
}

function MachineJobsDocument({
  machine,
  through,
  title,
  back,
}: {
  readonly machine: string;
  readonly through: IsoDate;
  readonly title: string;
  readonly back: ReactNode;
}) {
  const jobs = useAtomValue(machineJobsQuery(machine, through));
  const machines = useAtomValue(machinesAtom);
  if (AsyncResult.isFailure(jobs)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Couldn't load the list"
          reasons={[`Check that ${machine} is a machine's code, or reload the page to try again.`]}
        />
      </PrintShell>
    );
  }
  // The machine's name waits for the machine list, so the PDF is made once.
  if (!AsyncResult.isSuccess(jobs) || AsyncResult.isInitial(machines)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const rows = jobs.value;
  if (rows.length === 0) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={[`Nothing is outstanding on ${machine} through ${date(through)}.`]}
        />
      </PrintShell>
    );
  }
  const description = AsyncResult.isSuccess(machines)
    ? (machines.value.find((m) => m.code === machine)?.description ?? "")
    : "";
  return (
    <MachineJobsPdfView
      title={title}
      back={back}
      print={{ machine, description, through, today: todayIso(), rows }}
    />
  );
}

/** The list as a PDF (landscape, headers on every page), with Download PDF and Print. */
function MachineJobsPdfView({
  title,
  back,
  print,
}: {
  readonly title: string;
  readonly back: ReactNode;
  readonly print: MachineJobsPrint;
}) {
  const { machine, description, through, today, rows } = print;
  // Made again only when what it prints changes, not on every render.
  const input = useMemo(
    () => ({ machine, description, through, today, rows }),
    [machine, description, through, today, rows],
  );
  const pdf = useMadePdf(input, makeMachineJobsPdf);
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={back}
      fileName={`outstanding-${machine}-${through}`}
      frameTitle={`${machine} outstanding jobs PDF`}
    />
  );
}

const makeMachineJobsPdf = async (print: MachineJobsPrint) => {
  const { renderMachineJobsPdf } = await import("@/components/pdf/report/render");
  return renderMachineJobsPdf(print);
};
