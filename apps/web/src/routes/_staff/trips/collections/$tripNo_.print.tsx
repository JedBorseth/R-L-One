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
import { CollectionSheetDocument } from "@/components/trips/collection-sheet";
import { searchParams, string } from "@/lib/search-params";
import { collectionTripAtom } from "@/rpc/collection-trips";

const printSearch = searchParams({ supplier: string });

/** A collection trip's collection sheet, ready to print (OrderlineBOX's SupplierSheet). */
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
  const no = Number(tripNo);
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
  return (
    <PrintShell title={title} back={back} actions={<PrintButton />}>
      {trip.collections.length === 0 ? (
        <PrintNotice
          title="Nothing to print"
          reasons={[`${tripLabel(tripNo)} collects nothing yet.`]}
        />
      ) : (
        <CollectionSheetDocument trip={trip} supplierCode={supplier} />
      )}
    </PrintShell>
  );
}
