import { EMAILED_DOCUMENT_SIGHT, type EmailedDocument, type RpcName } from "@rl-one/domain";
import { useAccess } from "@/lib/access";

const SEND_RPC = {
  invoice: "emailInvoices",
  acknowledgement: "emailOrderAcknowledgements",
  purchase_order: "emailPurchaseOrders",
  pickup: "emailPickupReady",
  supplier_request: "emailSupplierRequest",
  price_increase: "emailPriceIncreaseLetter",
} as const satisfies { readonly [D in EmailedDocument]: RpcName };

/**
 * Whether the user may email a `document`: they may send it, and see everything their browser
 * puts in it (the server refuses anyone else).
 */
export const useMayEmail = (document: EmailedDocument): boolean => {
  const { can, canCall } = useAccess();
  return canCall(SEND_RPC[document]) && EMAILED_DOCUMENT_SIGHT[document].every(can);
};
