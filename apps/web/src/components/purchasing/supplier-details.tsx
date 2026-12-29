import { useAtomValue } from "@effect/atom-react";
import type { Supplier, SupplierAddress } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { DocumentSkeleton } from "@/components/print/print-page";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";

/** The supplier and its order addresses; the document prints without them if they fail. */
export function SupplierDetails({
  supplierCode,
  children,
}: {
  readonly supplierCode: string;
  readonly children: (
    supplier: Supplier | null,
    addresses: ReadonlyArray<SupplierAddress>,
  ) => ReactNode;
}) {
  const supplier = useAtomValue(supplierAtom(supplierCode));
  const addresses = useAtomValue(supplierAddressesAtom(supplierCode));
  if (AsyncResult.isInitial(supplier) || AsyncResult.isInitial(addresses)) {
    return <DocumentSkeleton />;
  }
  return children(
    AsyncResult.getOrElse(supplier, () => null),
    AsyncResult.getOrElse(addresses, () => [] as ReadonlyArray<SupplierAddress>),
  );
}
