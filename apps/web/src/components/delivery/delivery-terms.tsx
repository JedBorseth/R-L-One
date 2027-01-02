import {
  DELIVERY_METHOD_LABELS,
  type DeliveryMethod,
  type DeliveryTerms,
  DeliveryWindow,
  deliveryWindowLabel,
  FREIGHT_TERMS_LABELS,
  type FreightTerms,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { PhoneIcon } from "lucide-react";
import { ChoiceField } from "@/components/choice";
import { InputField } from "@/components/field-box";
import { useFieldContext } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** How the delivery window is picked on screen; `range` shows two times. */
type WindowKind = "any" | "am" | "pm" | "range";

/** Delivery terms as a form edits them: the window split into a kind and two times. */
export interface DeliveryTermsDraft {
  readonly deliveryMethod: DeliveryMethod;
  readonly windowKind: WindowKind;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly freightTerms: FreightTerms;
  readonly callAhead: boolean;
  readonly callAheadNote: string;
}

const isWindow = Schema.is(DeliveryWindow);

/** The draft's window as the contract writes it, or null when the range is incomplete. */
const windowOf = (d: DeliveryTermsDraft): string | null => {
  if (d.windowKind !== "range") return d.windowKind;
  const value = `${d.windowFrom}-${d.windowTo}`;
  return isWindow(value) ? value : null;
};

/** A form schema for the draft: a time range needs both times, the end after the start. */
export const DeliveryTermsDraftSchema = Schema.Struct({
  deliveryMethod: Schema.Literals(["own_truck", "carrier", "pickup"]),
  windowKind: Schema.Literals(["any", "am", "pm", "range"]),
  windowFrom: Schema.String,
  windowTo: Schema.String,
  freightTerms: Schema.Literals(["prepaid", "collect", "third_party"]),
  callAhead: Schema.Boolean,
  callAheadNote: Schema.String.check(
    Schema.isMaxLength(500, { message: "Keep the note under 500 characters" }),
  ),
}).check(
  Schema.makeFilter((d) =>
    windowOf(d) === null ? "Give the window's start and end, the end after the start" : undefined,
  ),
);

/** The draft for a customer's or despatch's terms. */
export const draftOf = (terms: DeliveryTerms): DeliveryTermsDraft => {
  const range = /^(\d\d:\d\d)-(\d\d:\d\d)$/.exec(terms.deliveryWindow);
  return {
    deliveryMethod: terms.deliveryMethod,
    windowKind: range ? "range" : (terms.deliveryWindow as WindowKind),
    windowFrom: range?.[1] ?? "",
    windowTo: range?.[2] ?? "",
    freightTerms: terms.freightTerms,
    callAhead: terms.callAhead,
    callAheadNote: terms.callAheadNote,
  };
};

/** The terms a valid draft stands for (`DeliveryTermsDraftSchema` has checked it). */
export const termsOf = (d: DeliveryTermsDraft): DeliveryTerms => ({
  deliveryMethod: d.deliveryMethod,
  deliveryWindow: windowOf(d) ?? "any",
  freightTerms: d.freightTerms,
  callAhead: d.callAhead,
  callAheadNote: d.callAhead ? d.callAheadNote.trim() : "",
});

const methodOptions = Object.entries(DELIVERY_METHOD_LABELS) as Array<[DeliveryMethod, string]>;
const freightOptions = Object.entries(FREIGHT_TERMS_LABELS) as Array<[FreightTerms, string]>;
const windowOptions: ReadonlyArray<[WindowKind, string]> = [
  ["any", "Any time"],
  ["am", "Morning (before noon)"],
  ["pm", "Afternoon (noon to 5 pm)"],
  ["range", "Between set times"],
];

/**
 * The delivery method, window, freight terms and call-ahead, bound to a form field holding a
 * `DeliveryTermsDraft`: `<form.AppField name="delivery">{() => <DeliveryTermsField />}`.
 * `dense` puts the call-ahead tick beside the window, two to a row on a phone too.
 */
export function DeliveryTermsField({ dense = false }: { readonly dense?: boolean }) {
  const field = useFieldContext<DeliveryTermsDraft>();
  const d = field.state.value;
  const set = (patch: Partial<DeliveryTermsDraft>) => {
    field.handleChange({ ...d, ...patch });
    field.handleBlur();
  };
  const id = field.name;
  const rangeError = d.windowKind === "range" && windowOf(d) === null;
  const pair = dense ? "grid grid-cols-2 gap-x-3" : "grid gap-4 sm:grid-cols-2";
  const windowChoice = (
    <ChoiceField
      label="Delivery window"
      value={d.windowKind}
      options={windowOptions}
      onChange={(windowKind) => set({ windowKind })}
    />
  );
  const callAhead = (
    <Field orientation="horizontal" className={dense ? "self-end pb-1.5" : undefined}>
      <Checkbox
        id={`${id}-call`}
        checked={d.callAhead}
        onCheckedChange={(checked) => set({ callAhead: checked === true })}
      />
      <FieldContent>
        <FieldLabel htmlFor={`${id}-call`} className="font-normal">
          Call ahead
        </FieldLabel>
        {!dense && <FieldDescription>The driver phones before arriving.</FieldDescription>}
      </FieldContent>
    </Field>
  );
  return (
    <div className={dense ? "grid gap-2.5 compact:gap-2" : "grid gap-4"}>
      <div className={pair}>
        <ChoiceField
          label="Delivery method"
          value={d.deliveryMethod}
          options={methodOptions}
          onChange={(deliveryMethod) => set({ deliveryMethod })}
        />
        <ChoiceField
          label="Freight terms"
          value={d.freightTerms}
          options={freightOptions}
          onChange={(freightTerms) => set({ freightTerms })}
        />
      </div>
      {dense ? (
        <div className={pair}>
          {windowChoice}
          {callAhead}
        </div>
      ) : (
        windowChoice
      )}
      {d.windowKind === "range" && (
        <Field data-invalid={rangeError || undefined}>
          <div className="grid grid-cols-2 gap-4">
            {(["From", "To"] as const).map((end) => (
              <div key={end} className="grid gap-2">
                <FieldLabel htmlFor={`${id}-${end.toLowerCase()}`}>{end}</FieldLabel>
                <Input
                  id={`${id}-${end.toLowerCase()}`}
                  type="time"
                  value={d[`window${end}`]}
                  onChange={(e) => set({ [`window${end}`]: e.target.value })}
                />
              </div>
            ))}
          </div>
          {rangeError && <FieldError>Give a start and an end, the end after the start.</FieldError>}
        </Field>
      )}
      {!dense && callAhead}
      {d.callAhead && (
        <InputField
          id={`${id}-note`}
          label="Call-ahead note"
          value={d.callAheadNote}
          maxLength={500}
          placeholder="Who to call and when, e.g. the dock, 30 min out"
          onValue={(value) => set({ callAheadNote: value })}
        />
      )}
    </div>
  );
}

/** "Our truck", or "Carrier: ZZ Freight" when a carrier is named. */
export const deliveryMethodText = (
  method: DeliveryMethod,
  haulier: string,
  /** The supplier ships it straight to the customer, whatever the terms say of our truck. */
  supplierDelivers = false,
): string => {
  if (supplierDelivers && method === "own_truck") return "Supplier delivers";
  const name = haulier.trim();
  if (!name) return DELIVERY_METHOD_LABELS[method];
  return method === "carrier" ? `Carrier: ${name}` : `${DELIVERY_METHOD_LABELS[method]} (${name})`;
};

/** A one-line summary: "Our truck · Morning · Prepaid". */
export const deliveryTermsText = (
  terms: DeliveryTerms,
  haulier = "",
  supplierDelivers = false,
): string =>
  [
    deliveryMethodText(terms.deliveryMethod, haulier, supplierDelivers),
    deliveryWindowLabel(terms.deliveryWindow),
    `Freight ${FREIGHT_TERMS_LABELS[terms.freightTerms].toLowerCase()}`,
  ].join(" · ");

/** A small "Call ahead" badge with the note as its tooltip. */
export function CallAheadBadge({ terms }: { readonly terms: DeliveryTerms }) {
  if (!terms.callAhead) return null;
  return (
    <Badge variant="outline" title={terms.callAheadNote || "Phone before arriving"}>
      <PhoneIcon />
      Call ahead
    </Badge>
  );
}
