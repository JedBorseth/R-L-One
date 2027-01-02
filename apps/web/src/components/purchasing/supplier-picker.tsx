import { SupplierCombobox } from "./supplier-select";

/**
 * A searchable supplier chooser, by name or code, over every supplier. Inactive ones are offered
 * too, marked: their last invoices still come in. With `noneLabel` it offers no supplier first.
 */
export function SupplierPicker({
  value,
  onChange,
  id,
  noneLabel,
  placeholder = "Choose a supplier",
  className,
}: {
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
  readonly id?: string | undefined;
  readonly noneLabel?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <SupplierCombobox
      id={id}
      value={value ?? ""}
      onChange={(code) => onChange(code || null)}
      offer={(all) => all}
      blank={noneLabel ? { value: `__none ${noneLabel}`, label: noneLabel } : undefined}
      className={className}
    >
      {(picked) =>
        value ? (
          <span className="flex min-w-0 items-baseline gap-2">
            {picked && <span className="truncate">{picked.name}</span>}
            <span className="text-muted-foreground font-mono text-[11.5px]">{value}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">{noneLabel ?? placeholder}</span>
        )
      }
    </SupplierCombobox>
  );
}
