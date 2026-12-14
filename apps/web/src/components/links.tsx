import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

/**
 * Links to one record's page, so every list can jump to the record a row names. Each takes
 * the record's key and renders it (or `children`) as the link text.
 */

const linkClass = "font-mono text-primary underline-offset-4 hover:underline";

type Key = string | number;

export function CustomerLink({ code, children }: { code: string; children?: ReactNode }) {
  return (
    <Link to="/customers/$code" params={{ code }} className={linkClass}>
      {children ?? code}
    </Link>
  );
}

export function SupplierLink({ code, children }: { code: string; children?: ReactNode }) {
  return (
    <Link to="/suppliers/$code" params={{ code }} className={linkClass}>
      {children ?? code}
    </Link>
  );
}

export function SpecLink({
  specNo,
  versionNo,
  children,
}: {
  specNo: Key;
  versionNo?: Key | null;
  children?: ReactNode;
}) {
  return (
    <Link
      to="/specs/$specNo"
      params={{ specNo: String(specNo) }}
      search={versionNo == null ? {} : { v: Number(versionNo) }}
      className={linkClass}
    >
      {children ?? (versionNo == null ? specNo : `${specNo}/${versionNo}`)}
    </Link>
  );
}

/** A quote by its number, shown as its reference (CPP0001) when given. */
export function QuoteLink({ quoteNo, children }: { quoteNo: Key; children?: ReactNode }) {
  return (
    <Link to="/quotes/$quoteNo" params={{ quoteNo: String(quoteNo) }} className={linkClass}>
      {children ?? quoteNo}
    </Link>
  );
}

export function OrderLink({ orderNo, children }: { orderNo: Key; children?: ReactNode }) {
  return (
    <Link to="/orders/$orderNo" params={{ orderNo: String(orderNo) }} className={linkClass}>
      {children ?? orderNo}
    </Link>
  );
}

export function JobLink({ woNo, children }: { woNo: Key; children?: ReactNode }) {
  return (
    <Link to="/production/$woNo" params={{ woNo: String(woNo) }} className={linkClass}>
      {children ?? woNo}
    </Link>
  );
}

export function PurchaseOrderLink({ poNo, children }: { poNo: Key; children?: ReactNode }) {
  return (
    <Link to="/purchasing/$poNo" params={{ poNo: String(poNo) }} className={linkClass}>
      {children ?? poNo}
    </Link>
  );
}

export function GoodsReceiptLink({ grnNo, children }: { grnNo: Key; children?: ReactNode }) {
  return (
    <Link to="/goods-in/$grnNo" params={{ grnNo: String(grnNo) }} className={linkClass}>
      {children ?? grnNo}
    </Link>
  );
}

export function PartLink({ partId, children }: { partId: Key; children: ReactNode }) {
  return (
    <Link to="/stock/$partId" params={{ partId: String(partId) }} className={linkClass}>
      {children}
    </Link>
  );
}

export function DespatchLink({ despatchNo, children }: { despatchNo: Key; children?: ReactNode }) {
  return (
    <Link
      to="/despatches/$despatchNo"
      params={{ despatchNo: String(despatchNo) }}
      className={linkClass}
    >
      {children ?? despatchNo}
    </Link>
  );
}

export function InvoiceLink({ invoiceNo, children }: { invoiceNo: Key; children?: ReactNode }) {
  return (
    <Link to="/invoices/$invoiceNo" params={{ invoiceNo: String(invoiceNo) }} className={linkClass}>
      {children ?? invoiceNo}
    </Link>
  );
}

export function StyleLink({ styleId, children }: { styleId: Key; children: ReactNode }) {
  return (
    <Link to="/setup/styles/$styleId" params={{ styleId: String(styleId) }} className={linkClass}>
      {children}
    </Link>
  );
}
