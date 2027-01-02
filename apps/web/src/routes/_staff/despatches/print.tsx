import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DespatchNotesPrint, parseDespatchNos } from "@/components/despatch/despatch-notes-print";
import { DocumentSkeleton, PrintShell } from "@/components/print/print-page";
import { searchParams } from "@/lib/search-params";

export const Route = createFileRoute("/_staff/despatches/print")({
  validateSearch: searchParams({
    /** BOL numbers, comma separated. One on its own arrives from the URL as a number. */
    nos: (value) =>
      typeof value === "string" || typeof value === "number" ? String(value) : undefined,
  }),
  component: DespatchNotesPrintPage,
});

function DespatchNotesPrintPage() {
  const { nos } = Route.useSearch();
  return (
    <ClientOnly
      fallback={
        <PrintShell title="Print BOLs" back={null}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <DespatchNotesPrint despatchNos={parseDespatchNos(nos)} />
    </ClientOnly>
  );
}
