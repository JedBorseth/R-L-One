import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, Quote } from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { pdfMaker } from "@/components/pdf/kit/maker";
import { describeQuote } from "@/components/quotes/pdf/describe-quote";
import { useAccess } from "@/lib/access";
import { contactsAtom, customerAtom, deliveryAddressesAtom, repCodesAtom } from "@/rpc/customers";
import { companySettingsAtom } from "@/rpc/invoices";
import type { QuotePdfInput } from "./quote-pdf-data";

/**
 * Everything the PDF of `quotes` prints, once it has all loaded; null until then. The customer,
 * Setup › Company and the rep come from the server; the customer's delivery addresses and
 * contacts only for staff who may see contact details (docs/auth.md). Something that fails to
 * load prints nothing, as a blank field. `usd` chooses US$ prices; by default they print for a
 * customer on US dollars.
 */
export function useQuotePdfInput({
  quotes,
  ctx,
  usd = null,
}: {
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
  readonly usd?: boolean | null;
}): QuotePdfInput | null {
  const seesContacts = useAccess().can("contacts.view");
  const code = (quotes[0]?.customerCode ?? null) as CustomerCode | null;
  const atom = useMemo(
    () =>
      Atom.readable((get) => ({
        company: get(companySettingsAtom),
        reps: get(repCodesAtom),
        customer: code === null ? null : get(customerAtom(code)),
        addresses: code === null || !seesContacts ? null : get(deliveryAddressesAtom(code)),
        contacts: code === null || !seesContacts ? null : get(contactsAtom(code)),
      })),
    [code, seesContacts],
  );
  const loaded = useAtomValue(atom);
  const items = useMemo(() => quotes.map((q) => describeQuote(q, ctx)), [quotes, ctx]);
  return useMemo(() => {
    const results = Object.values(loaded).filter((r) => r !== null);
    // Each field is a different AsyncResult type; only the tag matters here.
    if (results.some((r) => AsyncResult.isInitial(r as AsyncResult.AsyncResult<unknown, unknown>)))
      return null;
    const value = <A>(r: AsyncResult.AsyncResult<A, unknown> | null): A | null =>
      r !== null && AsyncResult.isSuccess(r) ? r.value : null;
    const customer = value(loaded.customer);
    const repCode = customer?.repCode ?? null;
    const rep = repCode === null ? null : value(loaded.reps)?.find((r) => r.code === repCode);
    const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);
    return {
      items,
      settings: ctx.settings,
      company: value(loaded.company),
      customer,
      addresses: value(loaded.addresses) ?? [],
      contacts: value(loaded.contacts) ?? [],
      rep: rep
        ? {
            code: rep.code,
            description: rep.description,
            phone: text(rep.attributes.phone),
            email: text(rep.attributes.email),
          }
        : null,
      showUsd: usd ?? customer?.currencyCode === "USD",
      seesContacts,
    };
  }, [loaded, items, ctx, usd, seesContacts]);
}

/** The PDF of `input`, titled `title`, made in the browser. */
export const makeQuotePdf = pdfMaker(
  () => import("./quote-pdf-file"),
  (m) => m.quotePdfFile,
  "There is no quote to print",
);

/** A blob's bytes. */
export const blobBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
