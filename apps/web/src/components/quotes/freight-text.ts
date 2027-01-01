import type { QuoteFreight } from "@rl-one/domain/quoting";
import { formatInteger } from "@/lib/format";

/**
 * A quote's freight in words, the quantities with the same amount said once: "$250.00 at 500 and
 * 1,000, $500.00 at 5,000". The price panel, the approver's view, the PDF and the email text all
 * say it with this. "" when there is none.
 */
export const freightWords = (
  freight: ReadonlyArray<QuoteFreight>,
  money: (total: number) => string,
): string => {
  const said = new Map<string, Array<string>>();
  for (const f of freight) {
    const text = money(f.total);
    said.set(text, [...(said.get(text) ?? []), formatInteger(f.quantity)]);
  }
  return [...said]
    .map(([text, at]) => {
      const last = at.at(-1) ?? "";
      return `${text} at ${at.length > 1 ? `${at.slice(0, -1).join(", ")} and ${last}` : last}`;
    })
    .join(", ");
};
