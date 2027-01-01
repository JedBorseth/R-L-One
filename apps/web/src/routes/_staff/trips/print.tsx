import { useAtomValue } from "@effect/atom-react";
import { type TripSheet, tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { useMemo } from "react";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import type { TripDocumentKind } from "@/components/trips/pdf/trip-pdf-doc";
import { useTripsPdf } from "@/components/trips/pdf/use-trip-pdf";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { useTodayOnce } from "@/lib/today";
import { tripBoardAtom, tripSheetAtom } from "@/rpc/trips";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const printSearch = searchParams({
  date: (value) => {
    const s = string(value);
    return s && ISO.test(s) ? s : undefined;
  },
  doc: literal(["pick", "drop"] as const),
});

/** The pick lists or drop lists of every trip on a day, in one PDF, a page a trip. */
export const Route = createFileRoute("/_staff/trips/print")({
  validateSearch: printSearch,
  component: DayPrintPage,
});

const TITLES: Record<TripDocumentKind, string> = { pick: "Pick lists", drop: "Drop lists" };

function DayPrintPage() {
  const today = useTodayOnce();
  const { date = today, doc = "drop" } = Route.useSearch();
  const title = `${TITLES[doc]} for ${formatDate(date)}`;
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToDay date={date} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <DayPrint date={date} doc={doc} title={title} />
    </ClientOnly>
  );
}

function BackToDay({ date }: { readonly date: string }) {
  return (
    <Link
      to="/trips"
      search={{ date }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Trips
    </Link>
  );
}

const isEmpty = ({ trip }: TripSheet) =>
  trip.stops.length === 0 && trip.lines.length === 0 && trip.pickups.length === 0;

function DayPrint({
  date,
  doc,
  title,
}: {
  readonly date: string;
  readonly doc: TripDocumentKind;
  readonly title: string;
}) {
  // The day's trips, then each one's sheet.
  const atom = useMemo(
    () =>
      Atom.readable((get) =>
        AsyncResult.map(get(tripBoardAtom(date)), (board) =>
          board.trips.map((t) => get(tripSheetAtom(t.tripNo))),
        ),
      ),
    [date],
  );
  const result = useAtomValue(atom);
  const sheets = useMemo(() => {
    if (!AsyncResult.isSuccess(result)) return null;
    const loaded = result.value.flatMap((s) => (AsyncResult.isSuccess(s) ? [s.value] : []));
    return loaded.length === result.value.length ? loaded : null;
  }, [result]);
  const run = useMemo(() => {
    const docs = (sheets ?? []).filter((s) => !isEmpty(s)).map((sheet) => ({ kind: doc, sheet }));
    return docs.length === 0 ? null : { title, docs };
  }, [sheets, doc, title]);
  const pdf = useTripsPdf(run);
  const back = <BackToDay date={date} />;
  const failed =
    AsyncResult.isFailure(result) ||
    (AsyncResult.isSuccess(result) && result.value.some((s) => AsyncResult.isFailure(s)));
  if (failed) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={["The day's trips couldn't be loaded."]} />
      </PrintShell>
    );
  }
  if (sheets === null) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  if (run === null) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={[
            sheets.length === 0
              ? `There are no trips on ${formatDate(date)}.`
              : `No trip on ${formatDate(date)} has a stop yet.`,
          ]}
        />
      </PrintShell>
    );
  }
  const leftOut = sheets.filter(isEmpty).map((s) => tripLabel(s.trip.tripNo));
  const other: TripDocumentKind = doc === "pick" ? "drop" : "pick";
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={back}
      // A file name can't hold the date's slashes.
      fileName={`${TITLES[doc]} ${date}`}
      frameTitle={`${TITLES[doc]} PDF`}
      actions={
        <Button variant="outline" asChild>
          <Link to="/trips/print" search={{ date, doc: other }}>
            {TITLES[other]}
          </Link>
        </Button>
      }
    >
      {leftOut.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Left out, no stops yet: {leftOut.join(", ")}.
        </p>
      )}
    </PdfPrintPage>
  );
}
