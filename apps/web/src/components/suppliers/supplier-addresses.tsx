import { useAtomSet } from "@effect/atom-react";
import { countryOfRegion, type SupplierAddress } from "@rl-one/domain";
import type * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { EllipsisIcon, MapPinPlusIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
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
import { describeExit } from "@/lib/errors";
import {
  createSupplierAddressAtom,
  deleteSupplierAddressAtom,
  supplierKey,
  updateSupplierAddressAtom,
} from "@/rpc/suppliers";
import { knowsRegionsOf, placeMismatch } from "./supplier-form";

const AddressForm = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/\S/, { message: "Name the address" })),
  address: Schema.String.check(
    Schema.isPattern(/^(?:[^\n]*\n){0,3}[^\n]*$/, { message: "At most 4 address lines" }),
  ),
  city: Schema.String,
  region: Schema.String.check(
    Schema.isPattern(/^([A-Za-z]{2})?$/, { message: "Two letters, like ON" }),
  ),
  postcode: Schema.String,
  country: Schema.String.check(
    Schema.isPattern(/^[A-Za-z]{2}$/, { message: "Two letters, like CA or US" }),
  ),
  location: LocationText,
  phone: Schema.String,
  active: Schema.Boolean,
});
type AddressForm = typeof AddressForm.Type;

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
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <MapPinPlusIcon />
          Add address
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add address</DialogTitle>
          <DialogDescription>
            An order or collection address for {supplierName}. It takes the next number.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AddressFields
            supplierCode={supplierCode}
            supplierCountry={supplierCountry}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Edit and delete on one of the supplier's addresses. */
export function SupplierAddressActions({ address }: { readonly address: SupplierAddress }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const setOpen = (which: "edit" | "delete") => (open: boolean) => setDialog(open ? which : null);
  const label = addressLabel(address);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for address ${label}`}
            title="Address actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "edit"} onOpenChange={setOpen("edit")}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit address</DialogTitle>
            <DialogDescription>{label}</DialogDescription>
          </DialogHeader>
          {dialog === "edit" && (
            <AddressFields
              supplierCode={address.supplierCode}
              address={address}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={setOpen("delete")}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete address {address.number}?</DialogTitle>
            <DialogDescription>
              An address a purchase order uses can't be deleted; make it inactive instead.
            </DialogDescription>
          </DialogHeader>
          {dialog === "delete" && (
            <DeleteAddressFields address={address} onDone={() => setDialog(null)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function DeleteAddressFields({
  address,
  onDone,
}: {
  readonly address: SupplierAddress;
  readonly onDone: () => void;
}) {
  const deleteAddress = useAtomSet(deleteSupplierAddressAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setFormError(null);
    const exit = await deleteAddress({
      payload: { id: address.id },
      reactivityKeys: [supplierKey(address.supplierCode)],
    });
    setBusy(false);
    const error = describeExit(exit);
    if (error) {
      setFormError(error);
      return;
    }
    toast.success(`Address ${address.number} deleted`);
    onDone();
  };
  return (
    <div className="grid gap-5">
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={remove}>
          Delete
        </Button>
      </DialogFooter>
    </div>
  );
}

function AddressFields({
  supplierCode,
  supplierCountry,
  address,
  onDone,
}: {
  readonly supplierCode: string;
  readonly supplierCountry?: string;
  readonly address?: SupplierAddress;
  readonly onDone: () => void;
}) {
  const createAddress = useAtomSet(createSupplierAddressAtom, { mode: "promiseExit" });
  const updateAddress = useAtomSet(updateSupplierAddressAtom, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  const defaultValues: AddressForm = {
    name: address?.name ?? "",
    address: address?.addressLines.join("\n") ?? "",
    city: address?.city ?? "",
    region: address?.region ?? "",
    postcode: address?.postcode ?? "",
    country: address?.country ?? supplierCountry ?? "CA",
    location: locationText(address?.location ?? null),
    phone: address?.phone ?? "",
    active: address?.active ?? true,
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(AddressForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const fields = {
        name: value.name.trim(),
        addressLines: value.address
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
        city: value.city.trim(),
        region: value.region.trim().toUpperCase(),
        postcode: value.postcode.trim().toUpperCase(),
        country: value.country.trim().toUpperCase(),
        location: locationOf(value.location),
        phone: value.phone.trim(),
      };
      const reactivityKeys = [supplierKey(supplierCode)];
      const exit: Exit.Exit<SupplierAddress, unknown> = address
        ? await updateAddress({
            payload: { id: address.id, ...fields, active: value.active },
            reactivityKeys,
          })
        : await createAddress({ payload: { supplierCode, ...fields }, reactivityKeys });
      if (exit._tag === "Success") {
        toast.success(`Address ${exit.value.number} ${address ? "saved" : "added"}`);
        onDone();
        return;
      }
      setFormError(describeExit(exit));
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <div className="grid gap-4">
        <form.AppField name="name">
          {(f) => <f.TextField label="Name" autoFocus autoComplete="off" />}
        </form.AppField>
        <form.AppField name="address">
          {(f) => <f.TextareaField label="Address" rows={3} placeholder="One line per row" />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-[1fr_6rem_9rem_6rem]">
          <form.AppField name="city">
            {(f) => <f.TextField label="City" autoComplete="off" />}
          </form.AppField>
          <form.AppField
            name="region"
            listeners={{
              // A province or state says which country it is in, unless the address is
              // abroad: another country's region can share its two letters.
              onChange: ({ value }) => {
                const country = countryOfRegion(value);
                if (country !== null && knowsRegionsOf(form.getFieldValue("country"))) {
                  form.setFieldValue("country", country);
                }
              },
            }}
          >
            {(f) => (
              <f.TextField label="Province" autoComplete="off" transform={(v) => v.toUpperCase()} />
            )}
          </form.AppField>
          <form.AppField name="postcode">
            {(f) => (
              <f.TextField
                label="Postal code"
                autoComplete="off"
                transform={(v) => v.toUpperCase()}
              />
            )}
          </form.AppField>
          <form.AppField
            name="country"
            validators={{
              onChangeListenTo: ["region"],
              onChange: ({ value, fieldApi }) =>
                placeMismatch(fieldApi.form.getFieldValue("region"), value),
              onSubmit: ({ value, fieldApi }) =>
                placeMismatch(fieldApi.form.getFieldValue("region"), value),
            }}
          >
            {(f) => (
              <f.TextField
                label="Country"
                autoComplete="off"
                maxLength={2}
                transform={(v) => v.toUpperCase()}
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="location">
          {() => <LocationField label="Location on the map (for collection stops)" />}
        </form.AppField>
        <form.AppField name="phone">
          {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        {address && (
          <form.AppField name="active">
            {(f) => (
              <f.CheckboxField
                label="Active"
                description="Keeps the address on file, marked out of use."
              />
            )}
          </form.AppField>
        )}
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
          <form.SubmitButton>{address ? "Save" : "Add address"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
