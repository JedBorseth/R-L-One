import type { CustomerCode, InvoiceSummary, IsoDate, ListInvoicesPayload } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import { monthKey, todayIso } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the invoicing screens. Every mutation here passes `invoicesKey`, so the
 * register and an open invoice refetch after issuing or posting invoices.
 */

export const invoicesKey = "invoices";
export const invoiceKey = (invoiceNo: number) => `invoice:${invoiceNo}`;

/** The server caps one page of `listInvoices` at 500 rows. */
const PAGE = 500;

/** The register covers this many calendar months, the current one included. */
export const HISTORY_MONTHS = 12;

/** First day of the oldest month in the register window. */
export const historyStart = (today = todayIso()) => `${monthKey(today, -(HISTORY_MONTHS - 1))}-01`;

/**
 * The invoice register: every invoice and credit note dated in the last twelve months,
 * plus anything older that accounting still has open (to issue or post). The
 * server pages at 500 rows, so each query is followed until a short page comes back.
 */
export const invoiceRegisterAtom = RlOneClient.runtime.factory
  .withReactivity([invoicesKey])(
    RlOneClient.runtime.atom(
      Effect.gen(function* () {
        const client = yield* RlOneClient;
        const all = Effect.fn("invoices.listAll")(function* (filter: ListInvoicesPayload) {
          const rows: Array<InvoiceSummary> = [];
          for (let offset = 0; ; offset += PAGE) {
            const page = yield* client("listInvoices", { ...filter, limit: PAGE, offset });
            rows.push(...page);
            if (page.length < PAGE) return rows;
          }
        });
        const [recent, toIssue, issued] = yield* Effect.all(
          [
            all({ from: historyStart() as IsoDate }),
            all({ status: "pending" }),
            all({ status: "issued" }),
          ],
          { concurrency: "unbounded" },
        );
        const byNo = new Map<number, InvoiceSummary>();
        for (const row of [...recent, ...toIssue, ...issued]) byNo.set(row.invoiceNo, row);
        return Array.from(byNo.values()).sort(
          (a, b) =>
            b.invoiceDate.localeCompare(a.invoiceDate) ||
            b.createdAt.getTime() - a.createdAt.getTime() ||
            b.invoiceNo - a.invoiceNo,
        );
      }),
    ),
  )
  .pipe(Atom.setIdleTTL("5 minutes"), Atom.swr({ staleTime: 0 }));

export const invoiceAtom = (invoiceNo: number) =>
  RlOneClient.query(
    "getInvoice",
    { invoiceNo },
    { reactivityKeys: [invoicesKey, invoiceKey(invoiceNo)] },
  );

/** The account record, for the bill-to block. */
export const invoiceCustomerAtom = (code: string) =>
  RlOneClient.query("getCustomer", { code: code as CustomerCode }, { timeToLive: "5 minutes" });

export const issueInvoicesMutation = RlOneClient.mutation("issueInvoices");
export const markInvoicesPostedMutation = RlOneClient.mutation("markInvoicesPosted");
export const createManualInvoiceMutation = RlOneClient.mutation("createManualInvoice");
export const createCreditNoteMutation = RlOneClient.mutation("createCreditNote");
export const voidInvoiceMutation = RlOneClient.mutation("voidInvoice");

/** Price units for manual invoice lines (EAC, THO, LOT, ...). */
export const priceUnitsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "unit", limit: 500 },
  { timeToLive: "5 minutes" },
);

/** Tax codes with their rates, for manual invoice lines and the totals preview. */
export const invoiceTaxCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "tax_code", limit: 500 },
  { timeToLive: "5 minutes" },
);

/**
 * How much of each line of an invoice its live (not void) credit notes already credit,
 * keyed by invoice line id. The credit note form starts from what is left.
 */
export const creditedQuantitiesAtom = Atom.family((invoiceNo: number) =>
  RlOneClient.runtime.factory
    .withReactivity([invoicesKey, invoiceKey(invoiceNo)])(
      RlOneClient.runtime.atom(
        Effect.gen(function* () {
          const client = yield* RlOneClient;
          const invoice = yield* client("getInvoice", { invoiceNo });
          const notes = yield* Effect.forEach(
            invoice.creditNotes.filter((note) => note.status !== "void"),
            (note) => client("getInvoice", { invoiceNo: note.invoiceNo }),
            { concurrency: 4 },
          );
          const credited = new Map<number, number>();
          for (const note of notes) {
            for (const line of note.lines) {
              if (line.creditedLineId === null) continue;
              credited.set(
                line.creditedLineId,
                (credited.get(line.creditedLineId) ?? 0) + line.quantity,
              );
            }
          }
          return credited;
        }),
      ),
    )
    .pipe(Atom.setIdleTTL("1 minute")),
);
