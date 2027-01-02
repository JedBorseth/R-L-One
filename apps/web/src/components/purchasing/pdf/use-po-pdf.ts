import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { pdfMaker } from "@/components/pdf/kit/maker";
import { attachmentsQuery } from "@/rpc/attachments";
import { companySettingsAtom } from "@/rpc/invoices";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";
import type { PoPdfInput } from "./po-pdf-data";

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

/** The PDF of the orders in `usePoPdfInputs`, made in the browser. */
export const makePurchaseOrdersPdf = pdfMaker(
  () => import("./po-pdf-file").then((m) => m.purchaseOrdersPdfFile),
  "There is no purchase order to print",
);
