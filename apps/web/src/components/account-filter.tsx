import { type ReactNode, useId } from "react";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";
import { SearchFilter } from "@/components/filters";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { useAccess } from "@/lib/access";

interface AccountFilterProps {
  readonly label?: string;
  /** The account code the list is narrowed to. */
  readonly value: string | undefined;
  readonly onChange: (code: string | undefined) => void;
}

/**
 * One account's rows: picked by name (`children`) where the list of them may be read (`list`),
 * typed as an account code otherwise (the shop floor).
 */
function AccountFilter({
  label,
  value,
  onChange,
  list,
  children,
}: Required<AccountFilterProps> & {
  readonly list: "pageCustomers" | "listSuppliers";
  readonly children: (picker: {
    readonly id: string;
    readonly value: string | null;
    readonly onChange: (code: string | null) => void;
  }) => ReactNode;
}) {
  const id = useId();
  const { canCall } = useAccess();
  return canCall(list) ? (
    <Labelled tight id={id} label={label} className="w-full sm:w-56">
      {children({
        id,
        value: value?.trim().toUpperCase() || null,
        onChange: (code) => onChange(code ?? undefined),
      })}
    </Labelled>
  ) : (
    <SearchFilter
      label={label}
      value={value ?? ""}
      placeholder="Account code"
      className="w-full sm:w-40"
      onChange={(next) => onChange(next.trim().toUpperCase() || undefined)}
    />
  );
}

export const CustomerFilter = ({ label = "Customer", ...filter }: AccountFilterProps) => (
  <AccountFilter label={label} list="pageCustomers" {...filter}>
    {(picker) => (
      <CustomerPicker {...picker} placeholder="All customers" noneLabel="All customers" />
    )}
  </AccountFilter>
);

export const SupplierFilter = ({
  label = "Supplier",
  noneLabel = "All suppliers",
  ...filter
}: AccountFilterProps & {
  /** The empty choice, for a page that shows nothing until a supplier is chosen. */
  readonly noneLabel?: string;
}) => (
  <AccountFilter label={label} list="listSuppliers" {...filter}>
    {(picker) => <SupplierPicker {...picker} noneLabel={noneLabel} />}
  </AccountFilter>
);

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
