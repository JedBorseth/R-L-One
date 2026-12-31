import type { ReactNode } from "react";

/** A Customer filter's value as the server's code, or "" when it is empty. */
export const typedCustomerCode = (text: string | undefined) => (text ?? "").trim().toUpperCase();

/**
 * A list filtered by a customer code from the address or the code box. Text that can't be a code (a name, a dash) is not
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
      “{customer?.trim()}” isn't a customer code. Choose the customer by name above.
    </p>
  );
}
