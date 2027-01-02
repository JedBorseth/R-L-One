import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, Quote } from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useMemo, useState } from "react";
import { describeQuote } from "@/components/quotes/quote-copy";
import { useAccess } from "@/lib/access";
import { contactsAtom, customerAtom, deliveryAddressesAtom, repCodesAtom } from "@/rpc/customers";
import { companySettingsAtom } from "@/rpc/invoices";
import type { PdfDocItem, QuotePdfInput } from "./quote-pdf-data";

/**
 * The customer's copy PDF in the browser: what it needs loaded (`useQuotePdfInput`), and the
 * PDF made from it (`useQuotePdf`, `makeQuotePdf`). This module stays light: react-pdf and the
 * fonts load only when a PDF is made (render-quote-pdf.ts, `import()`ed here).
 */

/** Loads react-pdf and the quote PDF, once. */
const loadRenderer = () => import("./render-quote-pdf");

/** Everything the PDF of `quotes` prints, once it has all loaded (`usePdfInput`). */
export function useQuotePdfInput({
  quotes,
  ctx,
  usd = null,
}: {
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
  readonly usd?: boolean | null;
}): QuotePdfInput | null {
  const items = useMemo(() => quotes.map((q) => describeQuote(q, ctx)), [quotes, ctx]);
  return usePdfInput({ items, settings: ctx.settings, usd });
}

/**
 * `items` with everything else their PDF prints, once it has loaded; null until then. The customer,
 * Setup › Company and the rep come from the server; the customer's delivery addresses and
 * contacts only for staff who may see contact details (docs/auth.md). Something that fails to
 * load prints nothing, as a blank field. `usd` chooses US$ prices; by default they print for a
 * customer on US dollars.
 */
export function usePdfInput({
  items,
  settings,
  usd = null,
}: {
  /** The same array until what it holds changes: a new one makes the PDF again. */
  readonly items: ReadonlyArray<PdfDocItem>;
  readonly settings: QuotePdfInput["settings"];
  readonly usd?: boolean | null;
}): QuotePdfInput | null {
  const seesContacts = useAccess().can("contacts.view");
  const code = (items[0]?.quote.customerCode ?? null) as CustomerCode | null;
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
      settings,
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
  }, [loaded, items, settings, usd, seesContacts]);
}

/** A made PDF: its bytes and how many pages it took. */
export interface QuotePdfMade {
  readonly blob: Blob;
  readonly pageCount: number;
}

/**
 * The PDF of `input` (made in the browser, no server involved), titled `title`. Throws when
 * there is nothing to print.
 */
export const makeQuotePdf = async (input: QuotePdfInput, title?: string): Promise<QuotePdfMade> => {
  const { renderQuotePdf } = await loadRenderer();
  const file = await renderQuotePdf(input, title);
  if (file === null) throw new Error("There is no quote to print");
  return { blob: file.blob, pageCount: file.pageCount };
};

export type QuotePdfState =
  | { readonly status: "making" }
  | ({ readonly status: "ready"; readonly url: string } & QuotePdfMade)
  | { readonly status: "failed"; readonly message: string };

/**
 * The PDF of `input`, made again whenever it changes, with a `blob:` URL to show, print and
 * download it; the URL is let go when a newer PDF replaces it or the page closes.
 */
export function useQuotePdf(input: QuotePdfInput | null, title?: string): QuotePdfState {
  const [state, setState] = useState<QuotePdfState>({ status: "making" });
  useEffect(() => {
    if (input === null) return;
    let live = true;
    let url: string | null = null;
    setState({ status: "making" });
    makeQuotePdf(input, title).then(
      (made) => {
        if (!live) return;
        url = URL.createObjectURL(made.blob);
        setState({ status: "ready", url, ...made });
      },
      (error: unknown) => {
        if (live) {
          setState({
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      live = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [input, title]);
  return input === null ? { status: "making" } : state;
}

/** A blob's bytes. */
export const blobBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
