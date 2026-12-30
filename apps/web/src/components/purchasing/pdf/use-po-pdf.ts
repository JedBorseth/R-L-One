import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import type { MadePdf } from "@/components/pdf/kit/pdf-frame";
import { attachmentsQuery } from "@/rpc/attachments";
import { companySettingsAtom } from "@/rpc/invoices";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";
import type { PoPdfInput } from "./po-pdf-data";

/**
 * Purchase order PDFs in the browser: what they need loaded (`usePoPdfInputs`), and the PDF
 * made from it (`makePurchaseOrdersPdf`). This module stays light: react-pdf and the fonts load
 * only when a PDF is made (render-po-pdf.ts, `import()`ed here).
 */

/** Loads react-pdf and the purchase order PDF, once. */
const loadRenderer = () => import("./render-po-pdf");

/**
 * Everything the PDF of `orders` prints, once it has all loaded; null until then (or while
 * `orders` is null). Each order's supplier and its addresses, Setup › Company, and a tooling
 * order's files. Something that fails to load prints nothing, as a blank field.
 */
export function usePoPdfInputs(
  orders: ReadonlyArray<PurchaseOrder> | null,
): ReadonlyArray<PoPdfInput> | null {
  const atom = useMemo(
    () =>
      Atom.readable((get) => {
        const codes = [...new Set((orders ?? []).map((o) => o.supplierCode))];
        return {
          company: get(companySettingsAtom),
          suppliers: new Map(
            codes.map((code) => [
              code,
              { supplier: get(supplierAtom(code)), addresses: get(supplierAddressesAtom(code)) },
            ]),
          ),
          files: new Map(
            (orders ?? [])
              .filter((o) => o.type === "tooling")
              .map((o) => [o.poNo, get(attachmentsQuery("purchaseOrder", String(o.poNo)))]),
          ),
        };
      }),
    [orders],
  );
  const loaded = useAtomValue(atom);
  return useMemo(() => {
    if (orders === null) return null;
    const results = [
      loaded.company,
      ...[...loaded.suppliers.values()].flatMap((s) => [s.supplier, s.addresses]),
      ...loaded.files.values(),
    ];
    // Each is a different AsyncResult type; only the tag matters here.
    if (results.some((r) => AsyncResult.isInitial(r as AsyncResult.AsyncResult<unknown, unknown>)))
      return null;
    const value = <A>(r: AsyncResult.AsyncResult<A, unknown> | undefined): A | null =>
      r !== undefined && AsyncResult.isSuccess(r) ? r.value : null;
    const company = value(loaded.company);
    return orders.map((order) => {
      const s = loaded.suppliers.get(order.supplierCode);
      return {
        order,
        supplier: value(s?.supplier),
        addresses: value(s?.addresses) ?? [],
        company,
        files: value(loaded.files.get(order.poNo)) ?? [],
      };
    });
  }, [orders, loaded]);
}

/** The PDF of `inputs`, made in the browser. Throws when there is nothing to print. */
export const makePurchaseOrdersPdf = async (
  inputs: ReadonlyArray<PoPdfInput>,
): Promise<MadePdf> => {
  const { renderPurchaseOrdersPdf } = await loadRenderer();
  const file = await renderPurchaseOrdersPdf(inputs);
  if (file === null) throw new Error("There is no purchase order to print");
  return { blob: file.blob, pageCount: file.pageCount };
};
