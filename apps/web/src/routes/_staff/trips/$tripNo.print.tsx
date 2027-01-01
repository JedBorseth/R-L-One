import { useAtomValue } from "@effect/atom-react";
import { type TripSheet, tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { useMemo } from "react";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import {
  TRIP_DOCUMENT_TITLES,
  type TripDocumentKind,
  tripPdfTitle,
} from "@/components/trips/pdf/trip-pdf-doc";
import { useTripPdf } from "@/components/trips/pdf/use-trip-pdf";
import { Button } from "@/components/ui/button";
import { recordNo } from "@/lib/record-no";
import { literal, searchParams } from "@/lib/search-params";
import { tripSheetAtom } from "@/rpc/trips";

const printSearch = searchParams({ doc: literal(["pick", "drop"] as const) });

/**
 * A trip's pick list or drop list as a one-page PDF, made in the browser, to print or download
 * (docs/transport.md, "Trip documents").
 */
export const Route = createFileRoute("/_staff/trips/$tripNo/print")({
  validateSearch: printSearch,
  component: TripPrintPage,
});

function TripPrintPage() {
  const { tripNo } = Route.useParams();
  const { doc = "drop" } = Route.useSearch();
  const no = recordNo(tripNo);
  const title = `${TRIP_DOCUMENT_TITLES[doc]} ${Number.isInteger(no) ? tripLabel(no) : ""}`;
  const back = <BackToTrips />;
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Trip" back={back}>
        <PrintNotice title="Can't print" reasons={[`"${tripNo}" is not a trip number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={back}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <TripPrint tripNo={no} doc={doc} title={title} />
    </ClientOnly>
  );
}

function BackToTrips({ date }: { readonly date?: string }) {
  return (
    <Link
      to="/trips"
      search={date ? { date } : {}}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Trips
    </Link>
  );
}

function TripPrint({
  tripNo,
  doc,
  title,
}: {
  readonly tripNo: number;
  readonly doc: TripDocumentKind;
  readonly title: string;
}) {
  const result = useAtomValue(tripSheetAtom(tripNo));
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={<BackToTrips />}>
        <PrintNotice title="Can't print" reasons={[`${tripLabel(tripNo)} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={<BackToTrips />}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const sheet = result.value;
  const trip = sheet.trip;
  if (trip.stops.length === 0 && trip.lines.length === 0 && trip.pickups.length === 0) {
    return (
      <PrintShell title={title} back={<BackToTrips date={trip.tripDate} />}>
        <PrintNotice
          title="Nothing to print"
          reasons={[`${tripLabel(tripNo)} has no stops yet.`]}
        />
      </PrintShell>
    );
  }
  return <TripPdfPage sheet={sheet} doc={doc} title={title} />;
}

function TripPdfPage({
  sheet,
  doc,
  title,
}: {
  readonly sheet: TripSheet;
  readonly doc: TripDocumentKind;
  readonly title: string;
}) {
  const input = useMemo(() => ({ kind: doc, sheet }), [doc, sheet]);
  const pdf = useTripPdf(input);
  const other: TripDocumentKind = doc === "pick" ? "drop" : "pick";
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={<BackToTrips date={sheet.trip.tripDate} />}
      fileName={tripPdfTitle(input)}
      frameTitle={`${TRIP_DOCUMENT_TITLES[doc]} PDF`}
      actions={
        <Button variant="outline" asChild>
          <Link
            to="/trips/$tripNo/print"
            params={{ tripNo: String(sheet.trip.tripNo) }}
            search={{ doc: other }}
          >
            {TRIP_DOCUMENT_TITLES[other]}
          </Link>
        </Button>
      }
    />
  );
}
