import { Link } from "@tanstack/react-router";

/**
 * The quote's customer by name, linked to the customer's page; the name alone for a quote to a
 * prospect with no account yet.
 */
export function QuoteCustomer({
  quote,
}: {
  readonly quote: { readonly customerCode: string | null; readonly customerName: string | null };
}) {
  const name = quote.customerName ?? quote.customerCode ?? "";
  if (quote.customerCode === null) return <>{name}</>;
  return (
    <Link
      to="/customers/$code"
      params={{ code: quote.customerCode }}
      className="hover:text-foreground underline-offset-4 hover:underline"
    >
      {name}
    </Link>
  );
}
