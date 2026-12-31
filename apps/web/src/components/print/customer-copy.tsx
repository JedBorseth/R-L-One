import type { ReactNode } from "react";
import { useAccess } from "@/lib/access";
import { whoCan } from "@/lib/who-can";
import { PrintNotice, PrintShell } from "./print-page";

/** Why someone without `prices.view` can't print what goes to a customer, and who can. */
export const customerCopyRefusal = () =>
  `Your role can't print customer copies: they show selling prices. ${whoCan("prices.view")} can.`;

/**
 * Customer papers (acknowledgements, invoices) only for staff who see selling prices: without
 * them every price would print as a dash, and the copy could still reach the customer.
 */
export function CustomerCopyOnly({
  title,
  back,
  children,
}: {
  readonly title: string;
  readonly back: ReactNode;
  readonly children: ReactNode;
}) {
  if (useAccess().can("prices.view")) return children;
  return (
    <PrintShell title={title} back={back}>
      <PrintNotice title="Can't print" reasons={[customerCopyRefusal()]} />
    </PrintShell>
  );
}
