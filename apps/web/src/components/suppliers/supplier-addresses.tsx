import { regionToSave, type SupplierAddress } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { MapPinPlusIcon } from "lucide-react";
import { toast } from "sonner";
import { EditOrDelete, FormDialog, openButton } from "@/components/customers/record-dialogs";
import {
  boxesFor,
  linesOf,
  RecordForm,
  RegionBox,
  trimmed,
  upperCase,
  valuesFrom,
} from "@/components/customers/record-form";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
  movedPin,
} from "@/components/delivery/location-field";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import {
  createSupplierAddressAtom,
  deleteSupplierAddressAtom,
  supplierKey,
  updateSupplierAddressAtom,
} from "@/rpc/suppliers";
import { COUNTRY_CHECK, CountryCode } from "./supplier-form";

const AddressForm = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/\S/, { message: "Name the address" })),
  address: Schema.String.check(
    Schema.isPattern(/^(?:[^\n]*\n){0,3}[^\n]*$/, { message: "At most 4 address lines" }),
  ),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: CountryCode,
  location: LocationText,
  phone: Schema.String,
  active: Schema.Boolean,
});
type AddressForm = typeof AddressForm.Type;
const { Text, Area, Tick, Box } = boxesFor<AddressForm>();

const addressLabel = (a: SupplierAddress) => `${a.number} · ${a.name || "Unnamed"}`;

/** "Add address" on a supplier's page: a numbered order or collection address. */
export function AddSupplierAddressDialog({
  supplierCode,
  supplierName,
  supplierCountry,
}: {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** The supplier's own country: a new address starts in it. */
  readonly supplierCountry: string;
}) {
  return (
    <FormDialog
      trigger={openButton(MapPinPlusIcon, "Add address")}
      className="sm:max-w-xl"
      title="Add address"
      hint={<>An order or collection address for {endOn(supplierName)} It takes the next number.</>}
    >
      {(close) => (
        <AddressFields
          supplierCode={supplierCode}
          supplierCountry={supplierCountry}
          onDone={close}
        />
      )}
    </FormDialog>
  );
}

/** Edit and delete on one of the supplier's addresses. */
export function SupplierAddressActions({ address }: { readonly address: SupplierAddress }) {
  const { supplierCode, number } = address;
  const label = addressLabel(address);
  return (
    <EditOrDelete
      label={`Actions for address ${label}`}
      title="Address actions"
      className="w-40"
      edit={{ title: "Edit address", hint: label, className: "sm:max-w-xl" }}
      remove={{
        name: `address ${number}`,
        hint: "An address a purchase order uses can't be deleted; make it inactive instead.",
        done: `Address ${number}`,
        id: address.id,
        save: [deleteSupplierAddressAtom, [supplierKey(supplierCode)]],
      }}
    >
      {(close) => <AddressFields supplierCode={supplierCode} address={address} onDone={close} />}
    </EditOrDelete>
  );
}

const fieldsOf = ({ address, active, ...value }: AddressForm) => ({
  ...trimmed(value),
  addressLines: linesOf(address),
  region: regionToSave(value.region, value.country),
  postcode: value.postcode.trim().toUpperCase(),
  country: value.country.trim().toUpperCase(),
  location: locationOf(value.location),
});

function AddressFields({
  supplierCode,
  supplierCountry = "CA",
  address,
  onDone,
}: {
  readonly supplierCode: string;
  readonly supplierCountry?: string;
  readonly address?: SupplierAddress;
  readonly onDone: () => void;
}) {
  const keys = [supplierKey(supplierCode)];
  const create = useSave(createSupplierAddressAtom, keys);
  const update = useSave(updateSupplierAddressAtom, keys);
  return (
    <RecordForm
      record={address}
      valuesOf={(from: SupplierAddress | undefined) =>
        valuesFrom(AddressForm, from, {
          address: from?.addressLines.join("\n") ?? "",
          country: from?.country ?? supplierCountry,
          location: locationText(from?.location ?? null),
          active: from?.active ?? true,
        })
      }
      schema={AddressForm}
      onSave={(value, { changes, base }) =>
        address
          ? update.run({
              id: address.id,
              ...changes((v) => ({ ...fieldsOf(v), active: v.active })),
              ...movedPin(value, base),
            })
          : create.run({ supplierCode, ...fieldsOf(value) })
      }
      onSaved={(saved) => {
        toast.success(`Address ${saved.number} ${address ? "saved" : "added"}`);
        onDone();
      }}
      error={create.error ?? update.error}
      onCancel={onDone}
      save={address ? "Save" : "Add address"}
    >
      <div className="grid gap-4">
        <Text name="name" label="Name" autoFocus autoComplete="off" />
        <Area name="address" label="Address" rows={3} placeholder="One line per row" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Text name="city" label="City" autoComplete="off" />
          <RegionBox label="Province" />
          <Text name="postcode" label="Postal code" autoComplete="off" transform={upperCase} />
          <Text
            name="country"
            validators={COUNTRY_CHECK}
            label="Country"
            autoComplete="off"
            maxLength={2}
            transform={upperCase}
          />
        </div>
        <Box name="location">
          <LocationField label="Location on the map (for collection stops)" />
        </Box>
        <Text name="phone" label="Phone" type="tel" autoComplete="off" />
        {address && (
          <Tick
            name="active"
            label="Active"
            description="Keeps the address on file, marked out of use."
          />
        )}
      </div>
    </RecordForm>
  );
}
