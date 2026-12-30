import {
  type BaseInputs,
  INK_NAME_MAX,
  type JobPrint,
  MAX_PRINT_COLOURS,
} from "@rl-one/domain/quoting";
import { FieldGrid, QuoteSection, SelectInput, TextInput } from "../fields.tsx";

const colourWord = (n: number) => `${n} colour${n === 1 ? "" : "s"}`;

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
          options={[
            { value: "0", label: "Plain" },
            ...Array.from({ length: MAX_PRINT_COLOURS }, (_, i) => ({
              value: String(i + 1),
              label: colourWord(i + 1),
            })),
          ]}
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
            onChange={(name) =>
              onChange(
                inks.map((k, j) => (j === i ? { ...k, name: name.slice(0, INK_NAME_MAX) } : k)),
              )
            }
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
      onChange={(inks) => {
        const { jobPrint: _, ...rest } = inputs;
        onChange((inks.length === 0 ? rest : { ...rest, jobPrint: { inks } }) as I);
      }}
      costing="add the printing under Extras and the plates under One-time charges"
    />
  );
}
