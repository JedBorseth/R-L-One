import { useAtomValue } from "@effect/atom-react";
import { type TripSheet, tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import {
  TRIP_DOCUMENT_TITLES,
  type TripDocumentKind,
  tripPdfTitle,
} from "@/components/trips/pdf/trip-pdf-doc";
import { useTripPdf } from "@/components/trips/pdf/use-trip-pdf";
import { BACK, BackArrow, NoPdf } from "@/components/trips/print-parts";
import { isBare } from "@/components/trips/trip-rows";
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
  if (!Number.isInteger(no) || no <= 0)
    return <NoPdf title="Trip" back={<BackToTrips />} cant={`"${tripNo}" is not a trip number.`} />;
  return (
    <ClientOnly fallback={<NoPdf title={title} back={<BackToTrips />} />}>
      <TripPrint tripNo={no} doc={doc} title={title} />
    </ClientOnly>
  );
}

function BackToTrips({ date }: { readonly date?: string }) {
  return (
    <Link to="/trips" search={date ? { date } : {}} className={BACK}>
      <BackArrow />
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
  if (AsyncResult.isFailure(result))
    return (
      <NoPdf title={title} back={<BackToTrips />} cant={`${tripLabel(tripNo)} was not found.`} />
    );
  if (!AsyncResult.isSuccess(result)) return <NoPdf title={title} back={<BackToTrips />} />;
  const sheet = result.value;
  if (isBare(sheet.trip))
    return (
      <NoPdf
        title={title}
        back={<BackToTrips date={sheet.trip.tripDate} />}
        nothing={`${tripLabel(tripNo)} has no stops yet.`}
      />
    );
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
