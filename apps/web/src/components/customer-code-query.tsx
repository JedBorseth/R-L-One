import type { ReactNode } from "react";

export const typedCustomerCode = (text: string | undefined) => (text ?? "").trim().toUpperCase();

/**
 * Text that can't be a code is not asked for: the server would refuse it, and the list say
 * something broke.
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
