import {
  type BaseInputs,
  INK_NAME_MAX,
  type JobPrint,
  MAX_PRINT_COLOURS,
} from "@rl-one/domain/quoting";
import { FieldGrid, QuoteSection, SelectInput, TextInput } from "../fields.tsx";
import { rowsOf } from "./fields-of.ts";
import { withOptional } from "./flags.ts";

/**
 * How many colours it prints and which, on the types that price no printing: for the
 * customer's copy and the item, not the price.
 */
export function InksSection({
  inks,
  onChange,
  costing,
}: {
  readonly inks: JobPrint["inks"];
  readonly onChange: (inks: JobPrint["inks"]) => void;
  /** Where the printing's cost goes: "add the printing as an extra ...". */
  readonly costing: string;
}) {
  const rows = rowsOf(inks, onChange);
  return (
    <QuoteSection
      title="Ink colours"
      help={
        <p>
          Prints on the customer's copy and goes on the item. It adds nothing to the price:{" "}
          {costing}.
        </p>
      }
    >
      <FieldGrid cols={4}>
        <SelectInput
          label="Printed"
          value={String(inks.length)}
          options={Array.from({ length: MAX_PRINT_COLOURS + 1 }, (_, n) => ({
            value: String(n),
            label: n === 0 ? "Plain" : `${n} colour${n === 1 ? "" : "s"}`,
          }))}
          onChange={(count) =>
            onChange(
              Array.from(
                { length: Number(count) },
                (_, i) => inks[i] ?? { name: "", kind: "stock" as const },
              ),
            )
          }
        />
        {inks.map((ink, i) => (
          <TextInput
            // A colour is its place in the list: two can share a name while being typed.
            key={i}
            label={`Colour ${i + 1}`}
            value={ink.name}
            placeholder="Black, PMS 186…"
            onChange={(name) => rows.change(i, { name: name.slice(0, INK_NAME_MAX) })}
          />
        ))}
      </FieldGrid>
    </QuoteSection>
  );
}

/** Printing on a partition or sheet (docs/quoting.md, "Printing on a partition or sheet"). */
export function JobPrintSection<I extends BaseInputs>({
  inputs,
  onChange,
}: {
  readonly inputs: I;
  readonly onChange: (next: I) => void;
}) {
  return (
    <InksSection
      inks={inputs.jobPrint?.inks ?? []}
      onChange={(inks) =>
        onChange(withOptional(inputs, "jobPrint", inks.length === 0 ? undefined : { inks }))
      }
      costing="add the printing under Extras and the plates under Tooling"
    />
  );
}
