import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";

/** Shown until a quote type's owner replaces its form. Delete once none uses it. */
export function PlaceholderForm(_: QuoteFormProps) {
  return (
    <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-sm">
      This quote type's inputs are not built yet.
    </p>
  );
}

export function PlaceholderRates(_: RatesEditorProps) {
  return <p className="text-muted-foreground text-sm">These rates are not editable yet.</p>;
}
