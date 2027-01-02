import { useAtomValue } from "@effect/atom-react";
import { tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import type { TripDocumentKind } from "@/components/trips/pdf/trip-pdf-doc";
import { useTripsPdf } from "@/components/trips/pdf/use-trip-pdf";
import { BACK, BackArrow, NoPdf } from "@/components/trips/print-parts";
import { isBare } from "@/components/trips/trip-rows";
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
    <ClientOnly fallback={<NoPdf title={title} back={<BackToDay date={date} />} />}>
      <DayPrint date={date} doc={doc} title={title} />
    </ClientOnly>
  );
}

function BackToDay({ date }: { readonly date: string }) {
  return (
    <Link to="/trips" search={{ date }} className={BACK}>
      <BackArrow />
      Trips
    </Link>
  );
}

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
    const docs = (sheets ?? [])
      .filter((s) => !isBare(s.trip))
      .map((sheet) => ({ kind: doc, sheet }));
    return docs.length === 0 ? null : { title, docs };
  }, [sheets, doc, title]);
  const pdf = useTripsPdf(run);
  const back = <BackToDay date={date} />;
  const failed =
    AsyncResult.isFailure(result) ||
    (AsyncResult.isSuccess(result) && result.value.some((s) => AsyncResult.isFailure(s)));
  if (failed) return <NoPdf title={title} back={back} cant="The day's trips couldn't be loaded." />;
  if (sheets === null) return <NoPdf title={title} back={back} />;
  if (run === null) {
    const why =
      sheets.length === 0
        ? `There are no trips on ${formatDate(date)}.`
        : `No trip on ${formatDate(date)} has a stop yet.`;
    return <NoPdf title={title} back={back} nothing={why} />;
  }
  const leftOut = sheets.filter((s) => isBare(s.trip)).map((s) => tripLabel(s.trip.tripNo));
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
