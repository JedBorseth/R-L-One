import { useAtomValue } from "@effect/atom-react";
import { type CollectionTrip, tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { tripPdfTitle } from "@/components/trips/pdf/trip-pdf-doc";
import { useTripPdf } from "@/components/trips/pdf/use-trip-pdf";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { recordNo } from "@/lib/record-no";
import { code, searchParams } from "@/lib/search-params";
import { collectionTripAtom } from "@/rpc/collection-trips";

/** The select's value for the whole trip's sheet. */
const WHOLE_TRIP = "__whole";

/** `supplier`: one supplier's own sheet; the whole trip's without it. */
const printSearch = searchParams({ supplier: code });

/**
 * A collection trip's collection sheet as a one-page PDF, made in the browser, to print or
 * download: the whole trip's for the driver, or one supplier's (OrderlineBOX's SupplierSheet),
 * picked on the page.
 */
export const Route = createFileRoute("/_staff/trips/collections/$tripNo_/print")({
  validateSearch: printSearch,
  component: CollectionSheetPage,
});

function Back({ tripNo }: { readonly tripNo: string }) {
  return (
    <Link
      to="/trips/collections/$tripNo"
      params={{ tripNo }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Collection trip
    </Link>
  );
}

function CollectionSheetPage() {
  const { tripNo } = Route.useParams();
  const no = recordNo(tripNo);
  const title = `Collection sheet ${Number.isInteger(no) ? tripLabel(no) : ""}`;
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Collection sheet" back={<Back tripNo={tripNo} />}>
        <PrintNotice title="Can't print" reasons={[`"${tripNo}" is not a trip number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<Back tripNo={tripNo} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <SheetPrint tripNo={no} title={title} />
    </ClientOnly>
  );
}

function SheetPrint({ tripNo, title }: { readonly tripNo: number; readonly title: string }) {
  const { supplier } = Route.useSearch();
  const navigate = Route.useNavigate();
  const result = useAtomValue(collectionTripAtom(tripNo));
  const back = <Back tripNo={String(tripNo)} />;
  if (AsyncResult.isFailure(result))
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`${tripLabel(tripNo)} was not found.`]} />
      </PrintShell>
    );
  if (!AsyncResult.isSuccess(result))
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  const trip = result.value;
  // The suppliers the truck calls at, in calling order, each once.
  const suppliers = [
    ...new Map(trip.collections.map((c) => [c.supplierCode, c.supplierName] as const)),
  ];
  const known =
    supplier === undefined || suppliers.some(([supplierCode]) => supplierCode === supplier);
  const showSheetFor = (next: string | undefined) =>
    void navigate({ search: next === undefined ? {} : { supplier: next }, replace: true });
  // A supplier no longer on the trip is no choice: the select then shows none chosen.
  const sheetFor = suppliers.length > 1 && (
    <Select
      value={known ? (supplier ?? WHOLE_TRIP) : ""}
      onValueChange={(v) => showSheetFor(v === WHOLE_TRIP ? undefined : v)}
    >
      <SelectTrigger className="w-64" aria-label="Sheet for">
        <SelectValue placeholder="Sheet for…" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={WHOLE_TRIP}>Whole trip</SelectItem>
        {suppliers.map(([supplierCode, supplierName]) => (
          <SelectItem key={supplierCode} value={supplierCode}>
            {supplierName}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (trip.collections.length === 0 || !known) {
    return (
      <PrintShell
        title={title}
        back={back}
        actions={
          <>
            {sheetFor}
            <PrintButton disabled />
          </>
        }
      >
        {trip.collections.length === 0 ? (
          <PrintNotice
            title="Nothing to print"
            reasons={[`${tripLabel(tripNo)} collects nothing yet.`]}
          />
        ) : (
          <PrintNotice
            title="Nothing to print"
            reasons={[`${tripLabel(tripNo)} collects nothing from ${supplier}.`]}
          >
            <Button variant="outline" onClick={() => showSheetFor(undefined)}>
              Show the whole trip
            </Button>
          </PrintNotice>
        )}
      </PrintShell>
    );
  }
  return (
    <SheetPdf trip={trip} supplierCode={supplier} title={title} back={back} actions={sheetFor} />
  );
}

function SheetPdf({
  trip,
  supplierCode,
  title,
  back,
  actions,
}: {
  readonly trip: CollectionTrip;
  readonly supplierCode: string | undefined;
  readonly title: string;
  readonly back: ReactNode;
  readonly actions: ReactNode;
}) {
  const input = useMemo(
    () => ({ kind: "collection" as const, trip, supplierCode }),
    [trip, supplierCode],
  );
  const pdf = useTripPdf(input);
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={back}
      fileName={tripPdfTitle(input)}
      frameTitle="Collection sheet PDF"
      actions={actions}
    />
  );
}
