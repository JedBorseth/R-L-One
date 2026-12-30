import { QUOTE_JOINS, type QuotePriceUnit } from "@rl-one/domain";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import type { QuoteCopyValue } from "./editor/draft";
import { FieldRow, QField, QuoteForm, QuoteSection, span } from "./fields";
import { type QuoteHeaderValue, ValidityFields } from "./quote-header";

const NO_JOIN = "none-set";

/**
 * The terms and the customer's copy fields (rl-erp's "On the quote PDF" fields and its PDF
 * builder's choices; docs/quoting.md, "The customer's copy"): the quote's date and how long it
 * stands, the price unit and delivered price, our ref, join and print, and the note,
 * attention, special instructions and, when the quoting settings print one, the "Approved by"
 * line. Saved with the quote and kept as
 * sent. The customer's name for the item ("Your ref") and where it ships are in the Job
 * section, and which quantities go to the customer are the Send ticks beside the prices.
 */
export function CustomerCopyFields({
  header,
  onHeaderChange,
  value,
  onChange,
  hasFreight,
  printedDefault,
  approvalLine,
  readOnly,
}: {
  readonly header: QuoteHeaderValue;
  readonly onHeaderChange: (patch: Partial<QuoteHeaderValue>) => void;
  readonly value: QuoteCopyValue;
  readonly onChange: (patch: Partial<QuoteCopyValue>) => void;
  /** Some break prices freight, so a delivered price can print. */
  readonly hasFreight: boolean;
  /** What Printed prints when left blank: the colours the quote prints with, or PLAIN. */
  readonly printedDefault: string;
  /** The copy prints an "Approved by" line (`printApprovalLine`), so it can be named. */
  readonly approvalLine: boolean;
  readonly readOnly: boolean;
}) {
  const id = useId();
  // Attention is a contact detail: hidden for staff without contacts.view.
  const seesContacts = useAccess().can("contacts.view");
  const f = (name: string) => `${id}-${name}`;
  const text = (key: "ourRef" | "printed" | "attention" | "approvedBy") => ({
    id: f(key),
    className: "h-9",
    value: value[key],
    disabled: readOnly,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ [key]: e.target.value }),
  });
  const joins: ReadonlyArray<string> =
    value.join !== "" && !(QUOTE_JOINS as ReadonlyArray<string>).includes(value.join)
      ? [...QUOTE_JOINS, value.join]
      : QUOTE_JOINS;

  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Terms"
        help={
          <p>
            The closing and terms printed under the prices are the same on every quote: change them
            in Setup, Quoting rates.
          </p>
        }
      >
        <FieldRow>
          <ValidityFields value={header} onChange={onHeaderChange} readOnly={readOnly} />
          <QField label="Price per" htmlFor={f("priceUnit")} className={span(3)}>
            <Select
              value={value.priceUnit}
              disabled={readOnly}
              onValueChange={(v) => onChange({ priceUnit: v as QuotePriceUnit })}
            >
              <SelectTrigger id={f("priceUnit")} className="h-9 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="each">each</SelectItem>
                <SelectItem value="per_m">per M (1,000)</SelectItem>
                <SelectItem value="per_set">per set</SelectItem>
              </SelectContent>
            </Select>
          </QField>
          {hasFreight && (
            <div className={`flex items-center gap-2 self-end pb-2 ${span(3)}`}>
              <Checkbox
                id={f("delivered")}
                checked={value.showDelivered}
                disabled={readOnly}
                onCheckedChange={(on) => onChange({ showDelivered: on === true })}
              />
              <Label htmlFor={f("delivered")} className="text-[13px] font-normal">
                Show delivered price
              </Label>
            </div>
          )}
        </FieldRow>
      </QuoteSection>
      <QuoteSection
        title="On the copy"
        help={
          <>
            <p>
              Our ref: blank prints the quote number. {CUSTOMER_REF_LABEL} (under Job) prints below
              it as “Your ref”.
            </p>
            <p>Printed: blank prints what the quote prints with.</p>
          </>
        }
      >
        <FieldRow>
          <QField label="Our ref (item #)" htmlFor={f("ourRef")} className={span(4)}>
            <Input {...text("ourRef")} placeholder="the quote number" />
          </QField>
          <QField label="Join" htmlFor={f("join")} className={span(4)}>
            <Select
              value={value.join === "" ? NO_JOIN : value.join}
              disabled={readOnly}
              onValueChange={(v) => onChange({ join: v === NO_JOIN ? "" : v })}
            >
              <SelectTrigger id={f("join")} className="h-9 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_JOIN}>—</SelectItem>
                {joins.map((j) => (
                  <SelectItem key={j} value={j}>
                    {j}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </QField>
          <QField label="Printed" htmlFor={f("printed")} className={span(4)}>
            <Input {...text("printed")} placeholder={printedDefault} />
          </QField>
          {seesContacts && (
            <QField label="Attention" htmlFor={f("attention")} className={span(6)}>
              <Input {...text("attention")} placeholder="Blank prints the quote's contact" />
            </QField>
          )}
          {approvalLine && (
            <QField label="Approved by" htmlFor={f("approvedBy")} className={span(6)}>
              <Input {...text("approvedBy")} placeholder="Blank leaves a line to sign" />
            </QField>
          )}
          <QField
            label="Note to the customer (top of the copy)"
            htmlFor={f("note")}
            className={span(6)}
          >
            <Textarea
              id={f("note")}
              rows={2}
              value={value.note}
              disabled={readOnly}
              placeholder="Thanks for the chance to quote…"
              onChange={(e) => onChange({ note: e.target.value })}
            />
          </QField>
          <QField label="Special instructions" htmlFor={f("special")} className={span(6)}>
            <Textarea
              id={f("special")}
              rows={2}
              value={value.specialInstructions}
              disabled={readOnly}
              onChange={(e) => onChange({ specialInstructions: e.target.value })}
            />
          </QField>
        </FieldRow>
      </QuoteSection>
    </QuoteForm>
  );
}
