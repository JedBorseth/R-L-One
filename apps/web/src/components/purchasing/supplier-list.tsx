import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SupplierSelect } from "./supplier-select";

/** Picks several suppliers, up to `most`: each one picked is listed, with a button to remove it. */
export function SupplierList({
  id,
  value,
  onChange,
  without = [],
  most,
  placeholder,
}: {
  readonly id: string;
  readonly value: ReadonlyArray<string>;
  readonly onChange: (codes: ReadonlyArray<string>) => void;
  /** Not offered: already asked. */
  readonly without?: ReadonlyArray<string>;
  readonly most: number;
  readonly placeholder: string;
}) {
  return (
    <div className="grid gap-2">
      {value.map((code, i) => (
        <div key={code} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SupplierSelect
              label={`Other supplier ${i + 1}`}
              value={code}
              without={[...without, ...value]}
              onChange={(next) => onChange(value.map((c) => (c === code ? next : c)))}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove other supplier ${i + 1}`}
            onClick={() => onChange(value.filter((c) => c !== code))}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      {value.length < most && (
        <SupplierSelect
          id={id}
          value=""
          placeholder={placeholder}
          noneLabel="No other supplier"
          without={[...without, ...value]}
          onChange={(code) => onChange([...value, code])}
        />
      )}
    </div>
  );
}
