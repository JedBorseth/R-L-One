import { useAtomValue } from "@effect/atom-react";
import { tripLabel } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { Choice } from "@/components/choice";
import { PdfPrintPage } from "@/components/pdf/pdf-view";
import { PrintButton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { tripPdfTitle } from "@/components/trips/pdf/trip-pdf-doc";
import { useTripPdf } from "@/components/trips/pdf/use-trip-pdf";
import { BACK, BackArrow, NoPdf } from "@/components/trips/print-parts";
import { Button } from "@/components/ui/button";
import { recordNo } from "@/lib/record-no";
import { code, searchParams } from "@/lib/search-params";
import { collectionTripAtom } from "@/rpc/collection-trips";

const WHOLE_TRIP = "__whole";

/** `supplier`: one supplier's own sheet; the whole trip's without it. */
const printSearch = searchParams({ supplier: code });

/**
 * The whole trip's collection sheet for the driver, or one supplier's (OrderlineBOX's
 * SupplierSheet).
 */
export const Route = createFileRoute("/_staff/trips/collections/$tripNo_/print")({
  validateSearch: printSearch,
  component: CollectionSheetPage,
});

function Back({ tripNo }: { readonly tripNo: string }) {
  return (
    <Link to="/trips/collections/$tripNo" params={{ tripNo }} className={BACK}>
      <BackArrow />
      Collection trip
    </Link>
  );
}

function CollectionSheetPage() {
  const { tripNo } = Route.useParams();
  const no = recordNo(tripNo);
  const title = `Collection sheet ${Number.isInteger(no) ? tripLabel(no) : ""}`;
  const back = <Back tripNo={tripNo} />;
  if (!Number.isInteger(no) || no <= 0)
    return (
      <NoPdf title="Collection sheet" back={back} cant={`"${tripNo}" is not a trip number.`} />
    );
  return (
    <ClientOnly fallback={<NoPdf title={title} back={back} />}>
      <SheetPrint tripNo={no} title={title} />
    </ClientOnly>
  );
}

function SheetPrint({ tripNo, title }: { readonly tripNo: number; readonly title: string }) {
  const { supplier } = Route.useSearch();
  const navigate = Route.useNavigate();
  const result = useAtomValue(collectionTripAtom(tripNo));
  const trip = AsyncResult.isSuccess(result) ? result.value : null;
  const input = useMemo(
    () =>
      trip?.collections.some((c) => supplier === undefined || c.supplierCode === supplier)
        ? { kind: "collection" as const, trip, supplierCode: supplier }
        : null,
    [trip, supplier],
  );
  const pdf = useTripPdf(input);
  const back = <Back tripNo={String(tripNo)} />;
  if (AsyncResult.isFailure(result))
    return <NoPdf title={title} back={back} cant={`${tripLabel(tripNo)} was not found.`} />;
  if (trip === null) return <NoPdf title={title} back={back} />;
  // The suppliers the truck calls at, in calling order, each once.
  const suppliers = [
    ...new Map(trip.collections.map((c) => [c.supplierCode, c.supplierName] as const)),
  ];
  const known = supplier === undefined || suppliers.some(([code]) => code === supplier);
  const showSheetFor = (next: string | undefined) =>
    void navigate({ search: next === undefined ? {} : { supplier: next }, replace: true });
  // A supplier no longer on the trip is no choice: the select then shows none chosen.
  const sheetFor = suppliers.length > 1 && (
    <Choice
      value={known ? (supplier ?? WHOLE_TRIP) : ""}
      onChange={(v) => showSheetFor(v === WHOLE_TRIP ? undefined : v)}
      options={[[WHOLE_TRIP, "Whole trip"], ...suppliers]}
      placeholder="Sheet for…"
      className="w-64"
      aria-label="Sheet for"
    />
  );
  if (input === null) {
    const bare = trip.collections.length === 0;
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
        <PrintNotice
          title="Nothing to print"
          reasons={[`${tripLabel(tripNo)} collects nothing ${bare ? "yet" : `from ${supplier}`}.`]}
        >
          {!bare && (
            <Button variant="outline" onClick={() => showSheetFor(undefined)}>
              Show the whole trip
            </Button>
          )}
        </PrintNotice>
      </PrintShell>
    );
  }
  return (
    <PdfPrintPage
      pdf={pdf}
      title={title}
      back={back}
      fileName={tripPdfTitle(input)}
      frameTitle="Collection sheet PDF"
      actions={sheetFor}
    />
  );
}
