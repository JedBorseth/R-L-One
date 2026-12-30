import { useAtomSet } from "@effect/atom-react";
import {
  CreateDeliveryAddressInput,
  type CustomerCode,
  countryOfRegion,
  type DeliveryAddress,
  type DeliveryRestriction,
  regionCountryMismatch,
  UpdateDeliveryAddressInput,
} from "@rl-one/domain";
import type * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  MapPinPlusIcon,
  PencilIcon,
  StarIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
} from "@/components/delivery/location-field";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  createDeliveryAddressMutation,
  customerKeys,
  updateDeliveryAddressMutation,
} from "@/rpc/customers";
import { COUNTRY_OPTIONS, NO_CODE, useAccountCodeOptions, useTaxCodeOptions } from "./code-choices";
import { describeCustomerError, failureOf } from "./customer-meta";
import { restrictionLabels } from "./delivery-restrictions";
import { AddressTaxWarning } from "./tax-warning";

export { restrictionLabels } from "./delivery-restrictions";

/** The tax code select's value for "use the customer's". */
const CUSTOMERS_CODE = "__customer";

export const restrictions = Object.keys(restrictionLabels) as Array<DeliveryRestriction>;

const AddressForm = Schema.Struct({
  // A blind despatch note names only the consignee, so every address has a name.
  name: Schema.String.check(
    Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter the site's name" }),
  ),
  shortName: Schema.String,
  address: Schema.String.check(
    Schema.makeFilter((s: string) => s.split("\n").filter((l) => l.trim()).length <= 4, {
      message: "At most 4 lines",
    }),
  ),
  city: Schema.String,
  region: Schema.String.check(
    Schema.isPattern(/^([A-Za-z]{2})?$/, { message: "Two letters, like ON" }),
  ),
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  contactName: Schema.String,
  contactEmail: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  taxCode: Schema.String,
  deliveryCode: Schema.String,
  zoneCode: Schema.String,
  location: LocationText,
  isDefault: Schema.Boolean,
  tradeDelivery: Schema.Boolean,
  alwaysBlind: Schema.Boolean,
  trailer_40ft: Schema.Boolean,
  short_vehicle: Schema.Boolean,
  tail_lift: Schema.Boolean,
  pallet_truck: Schema.Boolean,
  booking_24h: Schema.Boolean,
});
type AddressForm = typeof AddressForm.Type;

const decodeCreate = Schema.decodeUnknownSync(CreateDeliveryAddressInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateDeliveryAddressInput);

const valuesOf = (a: DeliveryAddress | undefined): AddressForm => ({
  name: a?.name ?? "",
  shortName: a?.shortName ?? "",
  address: a?.addressLines.join("\n") ?? "",
  city: a?.city ?? "",
  region: a?.region ?? "",
  postcode: a?.postcode ?? "",
  // Addresses used to be saved as Canadian whatever their state: one saved as Canadian opens
  // on the country its province or state is in.
  country:
    a === undefined || a.country === "CA" ? (countryOfRegion(a?.region ?? "") ?? "CA") : a.country,
  phone: a?.phone ?? "",
  contactName: a?.contactName ?? "",
  contactEmail: a?.contactEmail ?? "",
  taxCode: a?.taxCode ?? CUSTOMERS_CODE,
  deliveryCode: a?.deliveryCode ?? NO_CODE,
  zoneCode: a?.zoneCode ?? NO_CODE,
  location: locationText(a?.location ?? null),
  isDefault: a?.isDefault ?? false,
  tradeDelivery: a?.tradeDelivery ?? false,
  alwaysBlind: a?.alwaysBlind ?? false,
  trailer_40ft: a?.deliveryRestrictions.includes("trailer_40ft") ?? false,
  short_vehicle: a?.deliveryRestrictions.includes("short_vehicle") ?? false,
  tail_lift: a?.deliveryRestrictions.includes("tail_lift") ?? false,
  pallet_truck: a?.deliveryRestrictions.includes("pallet_truck") ?? false,
  booking_24h: a?.deliveryRestrictions.includes("booking_24h") ?? false,
});

/** The fields both create and update send. */
const fieldsOf = (value: AddressForm) => ({
  name: value.name.trim(),
  shortName: value.shortName.trim(),
  addressLines: value.address
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean),
  city: value.city.trim(),
  region: value.region.trim().toUpperCase(),
  postcode: value.postcode.trim().toUpperCase(),
  country: value.country,
  phone: value.phone.trim(),
  contactName: value.contactName.trim(),
  contactEmail: value.contactEmail.trim(),
  taxCode: value.taxCode === CUSTOMERS_CODE ? null : value.taxCode,
  deliveryCode: value.deliveryCode === NO_CODE ? null : value.deliveryCode,
  zoneCode: value.zoneCode === NO_CODE ? null : value.zoneCode,
  location: locationOf(value.location),
  isDefault: value.isDefault,
  tradeDelivery: value.tradeDelivery,
  alwaysBlind: value.alwaysBlind,
  deliveryRestrictions: restrictions.filter((r) => value[r]),
});

/**
 * What an update sends. A delivery code or zone the address already carries goes unsent: the
 * server refuses a retired code, and an address keeps the one it had before it was retired.
 */
const changesOf = (value: AddressForm, address: DeliveryAddress) => {
  const { deliveryCode, zoneCode, ...fields } = fieldsOf(value);
  return {
    ...fields,
    ...(deliveryCode === address.deliveryCode ? {} : { deliveryCode }),
    ...(zoneCode === address.zoneCode ? {} : { zoneCode }),
  };
};

/**
 * Add a delivery address to a customer, or (with `address`) change one. Used on the
 * customer's record, and from order entry and the manual invoice, which pick the new address
 * once it is saved.
 */
export function DeliveryAddressDialog({
  customerCode,
  address,
  trigger,
  open: controlledOpen,
  onOpenChange,
  onSaved,
}: {
  readonly customerCode: CustomerCode;
  readonly address?: DeliveryAddress | undefined;
  readonly trigger?: ReactNode;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onSaved?: (address: DeliveryAddress) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const editing = address !== undefined;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null && (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button variant="outline" size="sm" className="h-8">
              <MapPinPlusIcon />
              Add address
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing ? `Edit address ${address.number}` : "New delivery address"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Orders already going here keep it; changes show on their next BOL."
              : `Another place ${customerCode}'s goods can be delivered.`}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AddressFields
            customerCode={customerCode}
            address={address}
            onDone={() => setOpen(false)}
            onSaved={(saved) => {
              setOpen(false);
              onSaved?.(saved);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddressFields({
  customerCode,
  address,
  onDone,
  onSaved,
}: {
  readonly customerCode: CustomerCode;
  readonly address: DeliveryAddress | undefined;
  readonly onDone: () => void;
  readonly onSaved: (address: DeliveryAddress) => void;
}) {
  const create = useAtomSet(createDeliveryAddressMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateDeliveryAddressMutation, { mode: "promiseExit" });
  const taxCodes = useTaxCodeOptions(address?.taxCode ?? null);
  const deliveryCodes = useAccountCodeOptions(
    "delivery_code",
    address?.deliveryCode ?? null,
    "The customer's delivery code",
  );
  const zones = useAccountCodeOptions("zone", address?.zoneCode ?? null, "The customer's zone");
  // An address in a country other than the two offered keeps it as a choice.
  const countries =
    address === undefined || COUNTRY_OPTIONS.some((o) => o.value === address.country)
      ? COUNTRY_OPTIONS
      : [...COUNTRY_OPTIONS, { value: address.country, label: address.country }];
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: valuesOf(address),
    validators: { onChange: Schema.toStandardSchemaV1(AddressForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const reactivityKeys = [customerKeys(customerCode).addresses];
      const exit: Exit.Exit<DeliveryAddress, unknown> =
        address === undefined
          ? await create({
              payload: decodeCreate({ customerCode, ...fieldsOf(value) }),
              reactivityKeys,
            })
          : await update({
              payload: decodeUpdate({ id: address.id, ...changesOf(value, address) }),
              reactivityKeys,
            });
      if (exit._tag === "Success") {
        toast.success(
          address === undefined
            ? `Address ${exit.value.number} added`
            : `Address ${exit.value.number} saved`,
        );
        onSaved(exit.value);
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form (entering an order).
        e.stopPropagation();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <form.AppField name="name">
        {(f) => (
          <f.TextField
            label="Name"
            autoFocus
            autoComplete="off"
            placeholder="ZZ Warehouse"
            description="The site or consignee. A blind BOL shows this name, never the customer's."
          />
        )}
      </form.AppField>
      <form.AppField name="shortName">
        {(f) => (
          <f.TextField
            label="Short name"
            autoComplete="off"
            placeholder="ZZ North"
            description="Optional. Shown in place of the name when picking an address for an order."
          />
        )}
      </form.AppField>
      <form.AppField name="address">
        {(f) => (
          <f.TextareaField
            label="Address"
            description="Street lines, one per row, up to 4."
            rows={3}
          />
        )}
      </form.AppField>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="city">
          {(f) => <f.TextField label="City" autoComplete="off" />}
        </form.AppField>
        <form.AppField
          name="region"
          listeners={{
            // A province or state is in its country: typing one sets it.
            onChange: ({ value }) => {
              const country = countryOfRegion(value);
              if (country !== null) form.setFieldValue("country", country);
            },
          }}
        >
          {(f) => (
            <f.TextField
              label="Province / state"
              autoComplete="off"
              maxLength={2}
              transform={(v) => v.toUpperCase()}
            />
          )}
        </form.AppField>
        <form.AppField name="postcode">
          {(f) => (
            <f.TextField label="Postcode" autoComplete="off" transform={(v) => v.toUpperCase()} />
          )}
        </form.AppField>
        <form.AppField
          name="country"
          validators={{
            onChangeListenTo: ["region"],
            onChange: ({ value, fieldApi }) =>
              regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
            onSubmit: ({ value, fieldApi }) =>
              regionCountryMismatch(fieldApi.form.getFieldValue("region"), value) ?? undefined,
          }}
        >
          {(f) => (
            <f.SelectField
              label="Country"
              description="Printed on the BOL unless it is Canada."
              options={countries}
            />
          )}
        </form.AppField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="contactName">
          {(f) => (
            <f.TextField
              label="Contact name"
              autoComplete="off"
              description="Who to ask for here. Prints on the BOL, a blind one too."
            />
          )}
        </form.AppField>
        <form.AppField name="contactEmail">
          {(f) => <f.TextField label="Contact email" type="email" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="phone">
          {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="taxCode">
          {(f) => (
            <f.SelectField
              label="Tax code"
              description="Goods delivered here are taxed at this code."
              options={[
                { value: CUSTOMERS_CODE, label: "The customer's tax code" },
                ...taxCodes.options,
              ]}
            />
          )}
        </form.AppField>
      </div>
      <form.Subscribe
        selector={(s) => ({
          region: s.values.region,
          country: s.values.country,
          taxCode: s.values.taxCode,
        })}
      >
        {({ region, country, taxCode }) => (
          <AddressTaxWarning
            customerCode={customerCode}
            address={{
              region,
              country,
              taxCode: taxCode === CUSTOMERS_CODE ? null : taxCode,
            }}
          />
        )}
      </form.Subscribe>
      {(deliveryCodes.offered || zones.offered) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {deliveryCodes.offered && (
            <form.AppField name="deliveryCode">
              {(f) => (
                <f.SelectField
                  label="Delivery code"
                  description="The delivery area, for freight by delivery code."
                  options={deliveryCodes.options}
                />
              )}
            </form.AppField>
          )}
          {zones.offered && (
            <form.AppField name="zoneCode">
              {(f) => (
                <f.SelectField
                  label="Zone"
                  description="For freight by zone, when the post code is in none."
                  options={zones.options}
                />
              )}
            </form.AppField>
          )}
        </div>
      )}
      <form.AppField name="location">{() => <LocationField />}</form.AppField>
      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium">Delivery restrictions</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {restrictions.map((r) => (
            <form.AppField key={r} name={r}>
              {(f) => <f.CheckboxField label={restrictionLabels[r]} />}
            </form.AppField>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3">
        <form.AppField name="tradeDelivery">
          {(f) => <f.CheckboxField label="Trade delivery" />}
        </form.AppField>
        <form.AppField name="alwaysBlind">
          {(f) => (
            <f.CheckboxField
              label="Always ship blind"
              description="BOLs to this address start blind (no RL Packaging details). It needs a name."
            />
          )}
        </form.AppField>
        <form.AppField name="isDefault">
          {(f) => (
            <f.CheckboxField
              label="Default address"
              description="New orders for this customer go here unless changed."
            />
          )}
        </form.AppField>
      </div>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{address === undefined ? "Add address" : "Save"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Edit, make default, and deactivate or reactivate, on an address card. */
export function DeliveryAddressActions({
  customerCode,
  address,
}: {
  readonly customerCode: CustomerCode;
  readonly address: DeliveryAddress;
}) {
  const update = useAtomSet(updateDeliveryAddressMutation, { mode: "promiseExit" });
  const [editing, setEditing] = useState(false);
  const label = address.name || `address ${address.number}`;

  const change = async (
    patch: { readonly isDefault?: boolean; readonly active?: boolean },
    done: string,
  ) => {
    const exit = await update({
      payload: decodeUpdate({ id: address.id, ...patch }),
      reactivityKeys: [customerKeys(customerCode).addresses],
    });
    if (exit._tag === "Success") toast.success(done);
    else toast.error(describeCustomerError(failureOf(exit)));
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for ${label}`}
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          {address.active && !address.isDefault && (
            <DropdownMenuItem
              onSelect={() => void change({ isDefault: true }, `${label} is the default address`)}
            >
              <StarIcon />
              Make default
            </DropdownMenuItem>
          )}
          {address.active ? (
            <DropdownMenuItem
              onSelect={() =>
                void change({ active: false, isDefault: false }, `${label} deactivated`)
              }
            >
              <ArchiveIcon />
              Deactivate
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              onSelect={() => void change({ active: true }, `${label} reactivated`)}
            >
              <ArchiveRestoreIcon />
              Reactivate
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DeliveryAddressDialog
        customerCode={customerCode}
        address={address}
        trigger={null}
        open={editing}
        onOpenChange={setEditing}
      />
    </>
  );
}
