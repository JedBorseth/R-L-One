import { MAX_LOAD_TAGS } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintShell } from "@/components/print/print-page";
import { LoadTagsPrint } from "@/components/stock/load-tags";
import { boolean, searchParams } from "@/lib/search-params";

/** Pallet ids from the link, "1,2": a single one arrives as a number. */
const pallets = (value: unknown): string | undefined => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && /^\d+(,\d+)*$/.test(text) ? text : undefined;
};

/**
 * Load tags for any pallets (`pallets`, comma separated), or typed by hand without them. A
 * job's own pallets print from the job, with more to choose.
 */
export const Route = createFileRoute("/_staff/stock/load-tags")({
  validateSearch: searchParams({ pallets, barcode: boolean }),
  component: LoadTagsPage,
});

function LoadTagsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const ids = search.pallets?.split(",").map(Number).slice(0, MAX_LOAD_TAGS) ?? null;
  return (
    <ClientOnly
      fallback={
        <PrintShell title="Load tags" back={null}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <LoadTagsPrint
        key={search.pallets ?? "typed"}
        palletIds={ids}
        barcode={search.barcode ?? false}
        onBarcodeChange={(barcode) =>
          void navigate({
            search: (prev) => ({ ...prev, barcode: barcode || undefined }),
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
