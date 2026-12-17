import type { ReactNode } from "react";

/**
 * A board picker with the board's typed price ("Your $/MSF") beside its first row, label and
 * all, so the two take no more height than the picker. The picker's first row keeps clear of
 * it and wraps instead. On a narrow form the price goes under the picker.
 */
export function BoardAndPrice({
  price,
  children,
}: {
  readonly price: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="relative flex min-w-0 flex-col gap-2">
      <div className="min-w-0 [&_[role=status]]:px-2.5 [&_[role=status]]:py-1 [&_[role=status]]:text-[13px] [&_[role=status]]:leading-5 @xl/quote-form:[&>div>div:first-of-type]:pr-42">
        {children}
      </div>
      <div className="w-32 @xl/quote-form:absolute @xl/quote-form:top-0 @xl/quote-form:right-0 @xl/quote-form:w-auto @xl/quote-form:[&>div]:flex-row @xl/quote-form:[&>div]:items-center @xl/quote-form:[&>div]:gap-2! @xl/quote-form:[&_input]:w-22">
        {price}
      </div>
    </div>
  );
}
