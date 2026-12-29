import type { ReactNode } from "react";

/** The text of a "Customer code" filter as the server's code, or "" when it is empty. */
export const typedCustomerCode = (text: string | undefined) => (text ?? "").trim().toUpperCase();

/**
 * A list filtered by a typed customer code. Text that can't be a code (a name, a dash) is not
 * asked for: the server would refuse it, and the list would say something broke.
 */
export function CustomerCodeQuery({
  customer,
  children,
}: {
  readonly customer: string | undefined;
  readonly children: ReactNode;
}) {
  const code = typedCustomerCode(customer);
  if (code === "" || /^[A-Z0-9]{1,10}$/.test(code)) return children;
  return (
    <p role="status" className="text-muted-foreground text-sm">
      Type a customer code: up to 10 letters and digits, no spaces or dashes. To look one up by
      name, open Customers.
    </p>
  );
}
