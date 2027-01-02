import {
  CreateDeliveryAddressInput,
  type CustomerCode,
  countryOfRegion,
  type DeliveryAddress,
  type DeliveryRestriction,
  regionToSave,
  UpdateDeliveryAddressInput,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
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
  movedPin,
} from "@/components/delivery/location-field";
import { useSave } from "@/lib/use-save";
import {
  createDeliveryAddressMutation,
  customerKeys,
  updateDeliveryAddressMutation,
} from "@/rpc/customers";
import { countriesWith, useAccountCodeOptions, useTaxCodeOptions } from "./code-choices";
import { sayCustomerError } from "./customer-meta";
import { restrictionLabels } from "./delivery-restrictions";
import { FormDialog, openButton, RowMenu, useChange } from "./record-dialogs";
import {
  AddressText,
  boxesFor,
  CodeChoice,
  countryCheck,
  linesOf,
  OptionalEmail,
  picked,
  RecordForm,
  RegionBox,
  upperCase,
  useValue,
  valuesFrom,
} from "./record-form";
import { DRIVER_NOTE_HINT, DRIVER_NOTE_PLACEHOLDER } from "./standing-instructions";
import { AddressTaxNote } from "./tax-warning";

export { restrictionLabels } from "./delivery-restrictions";

/** The tax code select's value for an address with no code of its own. */
const BY_PROVINCE = "__province";

export const restrictions = Object.keys(restrictionLabels) as Array<DeliveryRestriction>;

/** The restrictions as a form holds them: a tick each. */
export const RestrictionTicks = {
  trailer_40ft: Schema.Boolean,
  short_vehicle: Schema.Boolean,
  tail_lift: Schema.Boolean,
  pallet_truck: Schema.Boolean,
  booking_24h: Schema.Boolean,
};

export const restrictionTicks = (held: ReadonlyArray<DeliveryRestriction> = []) =>
  Object.fromEntries(restrictions.map((r) => [r, held.includes(r)])) as Record<
    DeliveryRestriction,
    boolean
  >;

const AddressForm = Schema.Struct({
  // A blind despatch note names only the consignee, so every address has a name.
  name: Schema.String.check(
    Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter the site's name" }),
  ),
  shortName: Schema.String,
  address: AddressText,
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  contactName: Schema.String,
  contactEmail: OptionalEmail,
  taxCode: Schema.String,
  deliveryCode: CodeChoice,
  zoneCode: CodeChoice,
  location: LocationText,
  isDefault: Schema.Boolean,
  tradeDelivery: Schema.Boolean,
  alwaysBlind: Schema.Boolean,
  notifyBeforeShipping: Schema.Boolean,
  invoiceBeforeShipping: Schema.Boolean,
  driverNote: Schema.String,
  carrierName: Schema.String,
  freightBillTo: Schema.String,
  freightClass: Schema.String,
  ...RestrictionTicks,
});
type AddressForm = typeof AddressForm.Type;
const { Text, Area, Select, Tick, Box } = boxesFor<AddressForm>({ autoComplete: "off" });

const decodeCreate = Schema.decodeUnknownSync(CreateDeliveryAddressInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateDeliveryAddressInput);

const valuesOf = (a: DeliveryAddress | undefined): AddressForm =>
  valuesFrom(AddressForm, a, {
    address: a?.addressLines.join("\n") ?? "",
    // Addresses used to be saved as Canadian whatever their state: one saved as Canadian opens
    // on the country its province or state is in.
    country:
      a === undefined || a.country === "CA"
        ? (countryOfRegion(a?.region ?? "") ?? "CA")
        : a.country,
    taxCode: a?.taxCode ?? BY_PROVINCE,
    location: locationText(a?.location ?? null),
    ...restrictionTicks(a?.deliveryRestrictions),
  });

const taxCodeOf = (chosen: string) => (chosen === BY_PROVINCE ? null : chosen);

/** The fields both create and update send. */
const fieldsOf = (value: AddressForm) => ({
  ...picked(Struct.omit(value, ["address", ...restrictions])),
  addressLines: linesOf(value.address),
  region: regionToSave(value.region, value.country),
  postcode: value.postcode.trim().toUpperCase(),
  taxCode: taxCodeOf(value.taxCode),
  location: locationOf(value.location),
  deliveryRestrictions: restrictions.filter((r) => value[r]),
});

/**
 * Add a delivery address to a customer, or (with `address`) change one. Used on the
 * customer's record, and from order entry and the manual invoice, which pick the new address
 * once it is saved.
 */
export function DeliveryAddressDialog({
  customerCode,
  address,
  trigger,
  open,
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
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger === undefined ? openButton(MapPinPlusIcon, "Add address") : trigger}
      className="sm:max-w-lg"
      title={address ? `Edit address ${address.number}` : "New delivery address"}
      hint={
        address
          ? "A change goes onto every BOL that hasn't gone out yet. One already out keeps where it was sent."
          : `Another place ${customerCode}'s goods can be delivered.`
      }
    >
      {(close) => (
        <AddressFields
          customerCode={customerCode}
          address={address}
          onDone={close}
          onSaved={(saved) => {
            close();
            onSaved?.(saved);
          }}
        />
      )}
    </FormDialog>
  );
}

/** What goods sent to the address being typed are taxed at. */
function TaxNote({ customerCode }: { readonly customerCode: CustomerCode }) {
  const country = useValue("country");
  return (
    <AddressTaxNote
      customerCode={customerCode}
      address={{
        region: regionToSave(useValue("region"), country),
        country,
        taxCode: taxCodeOf(useValue("taxCode")),
      }}
    />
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
  const keys = [customerKeys(customerCode).addresses];
  const create = useSave(createDeliveryAddressMutation, keys, sayCustomerError);
  const update = useSave(updateDeliveryAddressMutation, keys, sayCustomerError);
  const taxCodes = useTaxCodeOptions(address?.taxCode ?? null);
  const deliveryCodes = useAccountCodeOptions(
    "delivery_code",
    address?.deliveryCode ?? null,
    "The customer's delivery code",
  );
  const zones = useAccountCodeOptions("zone", address?.zoneCode ?? null, "The customer's zone");

  return (
    <RecordForm
      record={address}
      valuesOf={valuesOf}
      schema={AddressForm}
      onSave={(value, { changes, base }) =>
        address
          ? update.run(
              decodeUpdate({
                id: address.id,
                ...changes(fieldsOf),
                ...movedPin(value, base),
                // One kept as Canadian whatever its state is put right (`valuesOf`).
                ...(value.country === address.country ? {} : { country: value.country }),
              }),
            )
          : create.run(decodeCreate({ customerCode, ...fieldsOf(value) }))
      }
      onSaved={(saved) => {
        toast.success(`Address ${saved.number} ${address ? "saved" : "added"}`);
        onSaved(saved);
      }}
      error={create.error ?? update.error}
      onCancel={onDone}
      save={address ? "Save" : "Add address"}
    >
      <Text
        name="name"
        label="Name"
        autoFocus
        placeholder="ZZ Warehouse"
        description="The site or consignee. A blind BOL shows this name, never the customer's."
      />
      <Text
        name="shortName"
        label="Short name"
        placeholder="ZZ North"
        description="Optional. Shown in place of the name when picking an address for an order."
      />
      <Area
        name="address"
        label="Address"
        description="Street lines, one per row, up to 4."
        rows={3}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Text name="city" label="City" />
        <RegionBox />
        <Text name="postcode" label="Postcode" transform={upperCase} />
        <Select
          name="country"
          validators={countryCheck()}
          label="Country"
          description="Printed on the BOL unless it is Canada."
          options={countriesWith(address?.country)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Text
          name="contactName"
          label="Contact name"
          description="Who to ask for here. Prints on the BOL, a blind one too."
        />
        <Text name="contactEmail" label="Contact email" type="email" />
        <Text name="phone" label="Phone" type="tel" />
        <Select
          name="taxCode"
          label="Tax code"
          description="By province: the customer's code in its own province, else the one in Setup."
          options={[{ value: BY_PROVINCE, label: "By province" }, ...taxCodes.options]}
        />
      </div>
      <TaxNote customerCode={customerCode} />
      {(deliveryCodes.offered || zones.offered) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {deliveryCodes.offered && (
            <Select
              name="deliveryCode"
              label="Delivery code"
              description="The delivery area, for freight by delivery code."
              options={deliveryCodes.options}
            />
          )}
          {zones.offered && (
            <Select
              name="zoneCode"
              label="Zone"
              description="For freight by zone, when the post code is in none."
              options={zones.options}
            />
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Text
          name="carrierName"
          label="Usual carrier"
          maxLength={200}
          description="Left empty, the customer's."
        />
        <Text name="freightClass" label="Freight class" maxLength={50} />
        <div className="sm:col-span-2">
          <Area
            name="freightBillTo"
            label="Bill freight to"
            rows={2}
            placeholder="Third party's name, address and account number"
          />
        </div>
      </div>
      <Area
        name="driverNote"
        label="Driver only"
        rows={2}
        placeholder={DRIVER_NOTE_PLACEHOLDER}
        description={`${DRIVER_NOTE_HINT} Left empty, the customer's.`}
      />
      <Box name="location">
        <LocationField />
      </Box>
      <fieldset className="grid gap-3">
        <legend className="mb-2 text-sm font-medium">Delivery restrictions</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {restrictions.map((r) => (
            <Tick key={r} name={r} label={restrictionLabels[r]} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3">
        <Tick name="tradeDelivery" label="Trade delivery" />
        <Tick
          name="alwaysBlind"
          label="Always ship blind"
          description="BOLs to this address start blind (no RL Packaging details). It needs a name."
        />
        <Tick
          name="notifyBeforeShipping"
          label="Notify before shipping"
          description="A BOL here can't ship until someone ticks that the customer was told."
        />
        <Tick
          name="invoiceBeforeShipping"
          label="Invoice before shipping"
          description="A BOL here can't ship until someone ticks that the invoice was sent."
        />
        <Tick
          name="isDefault"
          label="Default address"
          description="New orders for this customer go here unless changed."
        />
      </div>
    </RecordForm>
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
  const { id, active, isDefault } = address;
  const change = useChange(
    updateDeliveryAddressMutation,
    [customerKeys(customerCode).addresses],
    sayCustomerError,
  );
  const [editing, setEditing] = useState(false);
  const label = address.name || `address ${address.number}`;
  return (
    <>
      <RowMenu
        label={`Actions for ${label}`}
        modal
        rows={[
          [PencilIcon, "Edit", () => setEditing(true)],
          active &&
            !isDefault && [
              StarIcon,
              "Make default",
              () => change({ id, isDefault: true }, `${label} is the default address`),
            ],
          active
            ? [
                ArchiveIcon,
                "Deactivate",
                () => change({ id, active: false, isDefault: false }, `${label} deactivated`),
              ]
            : [
                ArchiveRestoreIcon,
                "Reactivate",
                () => change({ id, active: true }, `${label} reactivated`),
              ],
        ]}
      />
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
