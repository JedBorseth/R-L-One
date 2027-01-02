import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { DocumentSkeleton } from "@/components/print/print-page";
import { parseItems } from "@/components/specs/print-items";
import { ItemPricesPage } from "@/components/specs/print-prices";
import { onlyParams } from "@/lib/search-params";

/**
 * The approved prices of an item, or of several of one customer, as the customer's quotation:
 * `/specs/print?items=ABC1000,ABC1001`. Each item starts a page.
 */

interface PrintSearch {
  /** Comma-separated item numbers, in document order. */
  readonly items?: string;
}

export const Route = createFileRoute("/_staff/specs/print")({
  validateSearch: onlyParams((search: Record<string, unknown>): PrintSearch => {
    const items = parseItems(search.items);
    return items.length > 0 ? { items: items.join(",") } : {};
  }),
  component: ItemsPrintPage,
});

function ItemsPrintPage() {
  const { items: raw } = Route.useSearch();
  const items = useMemo(() => parseItems(raw), [raw]);
  return (
    <ClientOnly fallback={<DocumentSkeleton />}>
      <ItemPricesPage items={items} />
    </ClientOnly>
  );
}
