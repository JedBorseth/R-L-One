import { useId } from "react";
import { SearchFilter } from "@/components/filters";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";

interface AccountFilterProps {
  readonly label?: string;
  /** The account code the list is narrowed to. */
  readonly value: string | undefined;
  readonly onChange: (code: string | undefined) => void;
}

/**
 * One customer's rows: picked by name where the account list may be read (`sales.view`), typed as
 * an account code otherwise (the shop floor).
 */
export function CustomerFilter({ label = "Customer", value, onChange }: AccountFilterProps) {
  const id = useId();
  const { canCall } = useAccess();
  if (!canCall("pageCustomers")) return <CodeBox label={label} value={value} onChange={onChange} />;
  return (
    <div className="grid w-full gap-1.5 sm:w-56">
      <Label htmlFor={id}>{label}</Label>
      <CustomerPicker
        id={id}
        value={value?.trim().toUpperCase() || null}
        onChange={(code) => onChange(code ?? undefined)}
        placeholder="All customers"
        noneLabel="All customers"
      />
    </div>
  );
}

/** One supplier's rows, as `CustomerFilter`: by name with `purchasing.view`, else by code. */
export function SupplierFilter({
  label = "Supplier",
  noneLabel = "All suppliers",
  value,
  onChange,
}: AccountFilterProps & {
  /** The empty choice, for a page that shows nothing until a supplier is chosen. */
  readonly noneLabel?: string;
}) {
  const id = useId();
  const { canCall } = useAccess();
  if (!canCall("listSuppliers")) return <CodeBox label={label} value={value} onChange={onChange} />;
  return (
    <div className="grid w-full gap-1.5 sm:w-56">
      <Label htmlFor={id}>{label}</Label>
      <SupplierPicker
        id={id}
        value={value?.trim().toUpperCase() || null}
        onChange={(code) => onChange(code ?? undefined)}
        noneLabel={noneLabel}
      />
    </div>
  );
}

function CodeBox({ label, value, onChange }: Required<AccountFilterProps>) {
  return (
    <SearchFilter
      label={label}
      value={value ?? ""}
      placeholder="Account code"
      className="grid w-full gap-1.5 sm:w-40"
      onChange={(next) => onChange(next.trim().toUpperCase() || undefined)}
    />
  );
}

/** A report's customers, first to last by account code, as kept in the page's search params. */
interface CustomerRange {
  readonly customerFrom?: string | undefined;
  readonly customerTo?: string | undefined;
}

/**
 * "Customer from" and "Customer to". Choosing the first fills the last while that is empty, so
 * one choice shows one customer.
 */
export function CustomerRangeFilter({
  value,
  onChange,
}: {
  readonly value: CustomerRange;
  readonly onChange: (patch: CustomerRange) => void;
}) {
  return (
    <>
      <CustomerFilter
        label="Customer from"
        value={value.customerFrom}
        onChange={(customerFrom) =>
          onChange(
            customerFrom && !value.customerTo
              ? { customerFrom, customerTo: customerFrom }
              : { customerFrom },
          )
        }
      />
      <CustomerFilter
        label="Customer to"
        value={value.customerTo}
        onChange={(customerTo) => onChange({ customerTo })}
      />
    </>
  );
}
