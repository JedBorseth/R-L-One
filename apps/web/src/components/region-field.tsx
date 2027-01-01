import {
  countryOfRegion,
  knowsRegionsOf,
  postcodeCountryDoubt,
  provinceCode,
  regionChoices,
  regionInFull,
  regionProblem,
} from "@rl-one/domain";
import { useId, useRef, useState } from "react";
import { useFieldContext } from "@/components/form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { afterPress } from "@/lib/after-press";

/** What `regionCheck` reads of the form its field is in. */
interface RegionFieldApi {
  readonly form: { readonly getFieldValue: (name: never) => unknown };
}

/**
 * The province field's own check, against the form's country field (or none, where the address
 * has no country to pick). Put it on the field beside `RegionField`.
 */
export const regionCheck = (countryField: string | null) => {
  const check = ({
    value,
    fieldApi,
  }: {
    readonly value: string;
    readonly fieldApi: RegionFieldApi;
  }) =>
    regionProblem(
      value,
      countryField === null ? "" : String(fieldApi.form.getFieldValue(countryField as never) ?? ""),
    ) ?? undefined;
  return { onChange: check, onSubmit: check };
};

/**
 * An address's province or state: type its name or its two letters, or pick it from the list.
 * It is kept as the two letters, and says in full which one it took, because "AL" typed for
 * Alberta is Alabama. In Canada and the US the country follows it (`onCountry`).
 */
export function RegionField({
  label = "Province / state",
  country = "",
  onCountry,
  postcode = "",
}: {
  readonly label?: string;
  /** The address's country as it stands; "" where the address has no country field. */
  readonly country?: string;
  readonly onCountry?: (country: string) => void;
  /** The address's postcode, to doubt a state picked for a Canadian one. */
  readonly postcode?: string;
}) {
  const field = useFieldContext<string>();
  const listId = useId();
  const [typing, setTyping] = useState(false);
  /** The country before this typing moved it: "Alberta" starts with Alabama's two letters. */
  const before = useRef<string | null>(null);
  const text = field.state.value ?? "";
  const known = knowsRegionsOf(country);
  const problem = regionProblem(text, country);
  // Half a name is not a mistake until the person has moved on, unless nothing starts with it.
  const starts = regionChoices.some(
    (r) =>
      r.name.toLowerCase().startsWith(text.trim().toLowerCase()) ||
      r.code.toLowerCase().startsWith(text.trim().toLowerCase()),
  );
  const invalid = problem !== null && !(typing && (!known || starts));
  const doubt = known ? postcodeCountryDoubt(text, postcode) : null;
  const full = known ? regionInFull(text) : null;

  const type = (next: string) => {
    field.handleChange(next);
    if (!known || !onCountry) return;
    const within = countryOfRegion(next);
    if (within !== null) {
      before.current ??= country;
      if (within !== country) onCountry(within);
    } else if (before.current !== null) {
      onCountry(before.current);
      before.current = null;
    }
  };

  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
      <Input
        id={field.name}
        name={field.name}
        value={text}
        list={known ? listId : undefined}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        onFocus={() => setTyping(true)}
        onChange={(e) => type(e.target.value)}
        onBlur={() => {
          setTyping(false);
          before.current = null;
          const code = known ? provinceCode(text) : text.trim().toUpperCase();
          if (code !== null && code !== text) field.handleChange(code);
          afterPress(field.handleBlur);
        }}
      />
      {known && (
        <datalist id={listId}>
          {regionChoices.map((r) => (
            <option key={r.code} value={r.name}>
              {`${r.code}, ${r.country === "CA" ? "Canada" : "United States"}`}
            </option>
          ))}
        </datalist>
      )}
      {invalid ? (
        <FieldError>{problem}</FieldError>
      ) : doubt !== null ? (
        <p role="status" className="text-warning-ink text-sm">
          {doubt}
        </p>
      ) : full !== null ? (
        <FieldDescription>{full}</FieldDescription>
      ) : null}
    </Field>
  );
}
