import {
  type Attachment,
  type CompanySettings,
  emailedPurchaseOrdersName,
  type PurchaseOrder,
  type Supplier,
  type SupplierAddress,
} from "@rl-one/domain";

/**
 * What a purchase order's PDF prints, as the print pages load it. Pure data: no React, no RPC.
 */
export interface PoPdfInput {
  readonly order: PurchaseOrder;
  /** The supplier and its order addresses; the PO prints without them if they fail to load. */
  readonly supplier: Supplier | null;
  readonly addresses: ReadonlyArray<SupplierAddress>;
  /** Setup › Company: who the order is from, and where it delivers to by default. */
  readonly company: CompanySettings | null;
  /** A tooling order's files (the PO's attachments); old drawing revisions are left off. */
  readonly files: ReadonlyArray<Attachment>;
}

/** The PDF's title and file name, downloaded or emailed: "Purchase orders 90101, 90102". */
export const poPdfTitle = (inputs: ReadonlyArray<PoPdfInput>) =>
  emailedPurchaseOrdersName(inputs.map((i) => i.order.poNo));
