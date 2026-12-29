import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, CustomerSummary, DeliveryAddress } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { addDays, formatAddressLine, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  contactsAtom,
  customerListAtom,
  customerSearchAtom,
  deliveryAddressesAtom,
} from "@/rpc/customers";
import { FieldRow, QField, QuoteSection, span } from "./fields";

/** The quote's header as the editor drafts it. */
export interface QuoteHeaderValue {
  readonly customerCode: string | null;
  readonly contactId: number | null;
  readonly title: string;
  readonly quoteDate: string;
  readonly validDays: number;
}

/**
 * The quote's Job section: customer, contact, the customer's name for the item, title and
 * where it ships. Changing the customer clears the contact and the address.
 */
export function JobSection({
  value,
  onChange,
  yourRef,
  onYourRefChange,
  shipToAddressId,
  onShipToChange,
  customerName,
  readOnly,
}: {
  readonly value: QuoteHeaderValue;
  readonly onChange: (patch: Partial<QuoteHeaderValue>) => void;
  /** What the customer calls the item: the customer's copy's "Your ref". */
  readonly yourRef: string;
  readonly onYourRefChange: (yourRef: string) => void;
  /** The delivery address the copy ships to; null for the customer's default. */
  readonly shipToAddressId: number | null;
  readonly onShipToChange: (addressId: number | null) => void;
  /** The saved customer's name, shown until the customer list loads. */
  readonly customerName?: string | null | undefined;
  readonly readOnly: boolean;
}) {
  const ids = { title: useId(), yourRef: useId(), customer: useId(), shipTo: useId() };
  // Where it ships is a contact detail: hidden for staff without contacts.view.
  const seesContacts = useAccess().can("contacts.view");
  return (
    <QuoteSection
      title="Job"
      help={
        <p>
          {CUSTOMER_REF_LABEL}: {CUSTOMER_REF_HINT}
        </p>
      }
    >
      <FieldRow>
        <QField label="Customer" htmlFor={ids.customer} className={span(5)}>
          <CustomerPicker
            id={ids.customer}
            value={value.customerCode}
            fallbackName={customerName}
            onChange={(customerCode) =>
              customerCode !== value.customerCode && onChange({ customerCode, contactId: null })
            }
            disabled={readOnly}
          />
        </QField>
        <QField label="Contact" className={cn(span(4), "max-sm:col-span-6")}>
          <ContactSelect
            customerCode={value.customerCode}
            value={value.contactId}
            onChange={(contactId) => onChange({ contactId })}
            disabled={readOnly}
          />
        </QField>
        <QField label={CUSTOMER_REF_LABEL} htmlFor={ids.yourRef} className={span(3)}>
          <Input
            id={ids.yourRef}
            value={yourRef}
            disabled={readOnly}
            placeholder="e.g. BOX32"
            onChange={(e) => onYourRefChange(e.target.value)}
            className="h-9"
          />
        </QField>
        <QField
          label="Title: what is it?"
          htmlFor={ids.title}
          className={span(seesContacts ? 7 : 12)}
        >
          <Input
            id={ids.title}
            value={value.title}
            disabled={readOnly}
            placeholder="e.g. Shipper for 12 × 750 ml"
            onChange={(e) => onChange({ title: e.target.value })}
            className="h-9"
          />
        </QField>
        {seesContacts && (
          <QField label="Ship to" htmlFor={ids.shipTo} className={span(5)}>
            <ShipToSelect
              id={ids.shipTo}
              customerCode={value.customerCode}
              value={shipToAddressId}
              readOnly={readOnly}
              onChange={onShipToChange}
            />
          </QField>
        )}
      </FieldRow>
    </QuoteSection>
  );
}

/** When the quote is dated and how long it stands. */
export function ValidityFields({
  value,
  onChange,
  readOnly,
}: {
  readonly value: QuoteHeaderValue;
  readonly onChange: (patch: Partial<QuoteHeaderValue>) => void;
  readonly readOnly: boolean;
}) {
  const ids = { date: useId(), days: useId() };
  return (
    <>
      <QField label="Quote date" htmlFor={ids.date} className={span(3)}>
        <Input
          id={ids.date}
          type="date"
          value={value.quoteDate}
          disabled={readOnly}
          onChange={(e) => e.target.value && onChange({ quoteDate: e.target.value })}
          className="h-9"
        />
      </QField>
      <QField
        label="Valid for"
        htmlFor={ids.days}
        hint={`until ${formatDate(addDays(value.quoteDate, value.validDays))}`}
        className={span(3)}
      >
        <DaysInput
          id={ids.days}
          value={value.validDays}
          disabled={readOnly}
          onChange={(validDays) => onChange({ validDays })}
        />
      </QField>
    </>
  );
}

/** One of the customer's delivery addresses, or their default. */
function ShipToSelect({
  id,
  customerCode,
  value,
  readOnly,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string | null;
  readonly value: number | null;
  readonly readOnly: boolean;
  readonly onChange: (addressId: number | null) => void;
}) {
  if (customerCode === null) {
    return (
      <Select disabled>
        <SelectTrigger id={id} className="h-9 w-full">
          <SelectValue placeholder="Pick a customer first" />
        </SelectTrigger>
      </Select>
    );
  }
  return (
    <CustomerShipToSelect
      id={id}
      customerCode={customerCode as CustomerCode}
      value={value}
      readOnly={readOnly}
      onChange={onChange}
    />
  );
}

const DEFAULT_ADDRESS = "default";

function CustomerShipToSelect({
  id,
  customerCode,
  value,
  readOnly,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: CustomerCode;
  readonly value: number | null;
  readonly readOnly: boolean;
  readonly onChange: (addressId: number | null) => void;
}) {
  const result = useAtomValue(deliveryAddressesAtom(customerCode));
  const addresses = AsyncResult.isSuccess(result) ? result.value : [];
  // Where "default" ships: the address marked default, as the print and the order use.
  const fallback =
    addresses.find((a) => a.isDefault && a.active) ?? addresses.find((a) => a.isDefault);
  const picked = value === null ? undefined : addresses.find((a) => a.id === value);
  const shown = value === null ? fallback : picked;
  return (
    <Select
      value={value === null ? DEFAULT_ADDRESS : String(value)}
      disabled={readOnly}
      onValueChange={(v) => onChange(v === DEFAULT_ADDRESS ? null : Number(v))}
    >
      {/* The field shows where it ships: the address's name, and its street and town under it. */}
      <SelectTrigger
        id={id}
        className="w-full min-w-0 py-1 text-left data-[size=default]:h-auto data-[size=default]:min-h-(--control-h) *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:line-clamp-none"
      >
        <SelectValue>
          {shown ? (
            <ShipToOption
              name={`${shipToName(shown)}${value === null ? " (default)" : ""}`}
              where={formatAddressLine(shown)}
              oneLine
            />
          ) : value === null ? (
            "Their default delivery address"
          ) : AsyncResult.isSuccess(result) ? (
            `Address ${value}`
          ) : (
            ""
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="max-w-[min(32rem,calc(100vw-2rem))]">
        <SelectItem value={DEFAULT_ADDRESS}>
          <ShipToOption
            name="Their default delivery address"
            where={fallback ? `${shipToName(fallback)}: ${formatAddressLine(fallback)}` : ""}
          />
        </SelectItem>
        {addresses.map((a) => (
          <SelectItem key={a.id} value={String(a.id)}>
            <ShipToOption
              name={`${shipToName(a)}${a.active ? "" : " (inactive)"}`}
              where={formatAddressLine(a)}
            />
          </SelectItem>
        ))}
        {value !== null && !picked && (
          <SelectItem value={String(value)}>Address {value}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}

/** "2. ZZ depot": the address's number and name. */
const shipToName = (a: DeliveryAddress) =>
  `${a.number}. ${a.shortName || a.name || a.addressLines.find((l) => l.trim() !== "") || a.city || "Unnamed"}`;

/**
 * An address in the Ship to list: its name, with the street and town under it. `oneLine`
 * (the closed field) cuts each line short instead of wrapping it.
 */
function ShipToOption({
  name,
  where,
  oneLine = false,
}: {
  readonly name: string;
  readonly where: string;
  readonly oneLine?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className={oneLine ? "truncate" : undefined}>{name}</span>
      {where && (
        <span
          className={cn(
            "text-muted-foreground text-xs",
            oneLine ? "truncate" : "whitespace-normal",
          )}
        >
          {where}
        </span>
      )}
    </span>
  );
}

/** A whole number of days; commits only positive whole numbers. */
function DaysInput({
  id,
  value,
  onChange,
  disabled,
}: {
  readonly id: string;
  readonly value: number;
  readonly onChange: (days: number) => void;
  readonly disabled?: boolean | undefined;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value ? t : String(value)));
  }, [value]);
  return (
    <div className="relative flex items-center">
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={text}
        className="h-9 pr-11 text-right tabular-nums"
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.trim());
          if (Number.isInteger(n) && n > 0 && n <= 3650) onChange(n);
        }}
        onBlur={() => setText(String(value))}
      />
      <span className="text-muted-foreground pointer-events-none absolute right-2 text-xs">
        days
      </span>
    </div>
  );
}

const noCustomersAtom = Atom.make(AsyncResult.success<ReadonlyArray<CustomerSummary>>([]));

/**
 * A searchable customer chooser over the account list. With `allowNone` (the default) it
 * offers "No customer yet"; without it a customer must be picked. `customersOnly` leaves
 * prospects out (for invoicing). `buyersOnly` leaves the house account out: it holds stock
 * items and never orders or is invoiced.
 */
export function CustomerPicker({
  value,
  onChange,
  fallbackName,
  disabled,
  id,
  className,
  allowNone = true,
  placeholder = "No customer yet",
  invalid,
  customersOnly = false,
  buyersOnly = false,
  noneLabel = "No customer yet",
}: {
  readonly value: string | null;
  readonly onChange: (code: string | null) => void;
  readonly fallbackName?: string | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly allowNone?: boolean | undefined;
  readonly placeholder?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly customersOnly?: boolean | undefined;
  readonly buyersOnly?: boolean | undefined;
  /** The label of the empty choice, when `allowNone`. */
  readonly noneLabel?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const result = useAtomValue(customerListAtom);
  const listed = AsyncResult.isSuccess(result) ? result.value : [];
  // The list is one page long: past it, what is typed is also looked up on the server.
  const settled = useSettled(search.trim());
  const found = useAtomValue(
    open && listed.length >= 500 && settled ? customerSearchAtom(settled) : noCustomersAtom,
  );
  const all = AsyncResult.isSuccess(found)
    ? [...listed, ...found.value.filter((c) => !listed.some((l) => l.code === c.code))]
    : listed;
  const rows = all.filter(
    (c) =>
      (!customersOnly || (c.accountType === "customer" && !c.inactive)) &&
      (!buyersOnly || !c.houseAccount),
  );
  const selected = rows.find((c) => c.code === value);
  const name = selected?.name ?? fallbackName ?? null;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Each opening starts on the whole list, so the empty choice is there to pick.
        if (next) setSearch("");
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn("h-9 w-full justify-between px-3 font-normal", className)}
        >
          {value ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">{name ?? value}</span>
              <span className="text-muted-foreground font-mono text-[11.5px]">{value}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput
            placeholder="Search customer name or code…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>
              {AsyncResult.isInitial(result) ? "Loading customers…" : "No customers match."}
            </CommandEmpty>
            <CommandGroup>
              {allowNone && (
                <CommandItem
                  value={`__none ${noneLabel}`}
                  onSelect={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", value === null ? "opacity-100" : "opacity-0")}
                  />
                  <span className="text-muted-foreground">{noneLabel}</span>
                </CommandItem>
              )}
              {rows.map((c) => (
                <CommandItem
                  key={c.code}
                  value={`${c.code} ${c.name}`}
                  onSelect={() => {
                    onChange(c.code);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", c.code === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{c.name}</span>
                  <span className="text-muted-foreground ml-auto font-mono text-[11.5px]">
                    {c.code}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const NO_CONTACT = "none";

/** One of the customer's contacts, or none. */
function ContactSelect({
  customerCode,
  value,
  onChange,
  disabled,
}: {
  readonly customerCode: string | null;
  readonly value: number | null;
  readonly onChange: (contactId: number | null) => void;
  readonly disabled?: boolean | undefined;
}) {
  if (customerCode === null) {
    return (
      <Select disabled>
        <SelectTrigger className="h-9 w-full" aria-label="Contact">
          <SelectValue placeholder="Pick a customer first" />
        </SelectTrigger>
      </Select>
    );
  }
  return (
    <CustomerContactSelect
      customerCode={customerCode as CustomerCode}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  );
}

function CustomerContactSelect({
  customerCode,
  value,
  onChange,
  disabled,
}: {
  readonly customerCode: CustomerCode;
  readonly value: number | null;
  readonly onChange: (contactId: number | null) => void;
  readonly disabled?: boolean | undefined;
}) {
  const result = useAtomValue(contactsAtom(customerCode));
  const contacts = AsyncResult.isSuccess(result) ? result.value : [];
  const known = value === null || contacts.some((c) => c.id === value);
  return (
    <Select
      value={value === null ? NO_CONTACT : String(value)}
      onValueChange={(v) => onChange(v === NO_CONTACT ? null : Number(v))}
      disabled={disabled}
    >
      <SelectTrigger className="h-9 w-full" aria-label="Contact">
        <SelectValue placeholder="No contact" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_CONTACT}>
          {contacts.length || AsyncResult.isInitial(result) ? "No contact" : "No contacts on file"}
        </SelectItem>
        {contacts.map((c) => (
          <SelectItem key={c.id} value={String(c.id)}>
            {[c.forename, c.surname].filter(Boolean).join(" ")}
            {c.jobTitle && <span className="text-muted-foreground"> · {c.jobTitle}</span>}
          </SelectItem>
        ))}
        {!known && value !== null && (
          <SelectItem value={String(value)}>Contact #{value}</SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
