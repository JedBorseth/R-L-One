import { useAtomValue } from "@effect/atom-react";
import { tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import {
  DropListDocument,
  PickListDocument,
  TRIP_DOCUMENT_TITLES,
  type TripDocumentKind,
} from "@/components/trips/trip-documents";
import { Button } from "@/components/ui/button";
import { literal, searchParams } from "@/lib/search-params";
import { tripSheetAtom } from "@/rpc/trips";

const printSearch = searchParams({ doc: literal(["pick", "drop"] as const) });

/** A trip's pick list or drop list, ready to print (docs/transport.md, "Trip documents"). */
export const Route = createFileRoute("/_staff/trips/$tripNo/print")({
  validateSearch: printSearch,
  component: TripPrintPage,
});

function TripPrintPage() {
  const { tripNo } = Route.useParams();
  const { doc = "drop" } = Route.useSearch();
  const no = Number(tripNo);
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
  const other: TripDocumentKind = doc === "pick" ? "drop" : "pick";
  return (
    <PrintShell
      title={title}
      back={<BackToTrips date={sheet.trip.tripDate} />}
      actions={
        <>
          <Button variant="outline" asChild>
            <Link
              to="/trips/$tripNo/print"
              params={{ tripNo: String(tripNo) }}
              search={{ doc: other }}
            >
              {TRIP_DOCUMENT_TITLES[other]}
            </Link>
          </Button>
          <PrintButton />
        </>
      }
    >
      {sheet.trip.stops.length === 0 &&
      sheet.trip.lines.length === 0 &&
      sheet.trip.pickups.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[`${tripLabel(tripNo)} has no stops yet.`]}
        />
      ) : doc === "pick" ? (
        <PickListDocument sheet={sheet} />
      ) : (
        <DropListDocument sheet={sheet} />
      )}
    </PrintShell>
  );
}
