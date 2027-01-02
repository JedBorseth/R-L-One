import type { CustomerCode } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { useListed } from "@/components/customers/code-choices";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { FormDialog } from "@/components/customers/record-dialogs";
import { NONE } from "@/components/estimating/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { SaveForm } from "@/components/save-form";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { useSave } from "@/lib/use-save";
import { stylesAtom } from "@/rpc/estimating";
import { createSpecMutation, specsKey } from "@/rpc/specs";
import { halfSize, parseSixteenths, sizeProblem } from "./spec-format";

/** "New spec" on the spec list or a customer's page, and the dialog it opens. */
export function NewSpecButton({ customerCode }: { readonly customerCode?: string }) {
  const { canCall } = useAccess();
  const [open, setOpen] = useState(false);
  if (!canCall("createSpec")) return null;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <PlusIcon />
        New item
      </Button>
      <NewSpecDialog open={open} onOpenChange={setOpen} customerCode={customerCode} />
    </>
  );
}

interface NewSpec {
  readonly customerCode?: string | undefined;
  readonly onCreated?: ((specNo: string) => void) | undefined;
}

/**
 * Creates a pending spec, for `customerCode` or a customer to pick, and opens it. It asks for
 * what identifies the box; the spec page takes the rest (board, route, prices). A style
 * brings its standard route. With `onCreated` it stays where it is (order entry) and hands
 * the new item's number back instead.
 */
export function NewSpecDialog({
  open,
  onOpenChange,
  ...item
}: NewSpec & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} className="sm:max-w-lg">
      {(close) => <NewSpecForm {...item} onDone={close} />}
    </FormDialog>
  );
}

function NewSpecForm({
  customerCode: fixedCustomer,
  onCreated,
  onDone,
}: NewSpec & { readonly onDone: () => void }) {
  const navigate = useNavigate();
  const create = useSave(createSpecMutation, [specsKey]);
  const styles = useListed(stylesAtom({}));
  const [customerCode, setCustomerCode] = useState<string | null>(fixedCustomer ?? null);
  const [description, setDescription] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [styleId, setStyleId] = useState(NONE);
  const [size, setSize] = useState({ length: "", width: "", depth: "" });
  useDirtyDialog(styleId !== NONE || customerCode !== (fixedCustomer ?? null));
  useSavingDialog(create.busy);

  const submit = async () => {
    if (!customerCode) return create.refuse("Choose the customer.");
    if (!description.trim()) return create.refuse("Describe the product.");
    for (const [name, text] of Object.entries(size)) {
      const problem = sizeProblem(text);
      if (problem) return create.refuse(`The ${name}: ${problem}.`);
    }
    const half = halfSize(size.length, size.width);
    if (half) return create.refuse(`${half}.`);
    const created = await create.run({
      customerCode: customerCode as CustomerCode,
      description: description.trim(),
      customerRef: customerRef.trim(),
      ...(styleId === NONE ? {} : { styleId: Number(styleId) }),
      length16ths: parseSixteenths(size.length) ?? 0,
      width16ths: parseSixteenths(size.width) ?? 0,
      depth16ths: parseSixteenths(size.depth) ?? 0,
    });
    if (!created) return;
    const specNo = String(created.value.specNo);
    toast.success(`Item ${specNo} created`, {
      description: onCreated
        ? "Pending: approve it to put it on an order."
        : "Pending: add its board, route and prices.",
    });
    onDone();
    if (onCreated) return onCreated(specNo);
    void navigate({ to: "/specs/$specNo", params: { specNo }, search: {} });
  };

  return (
    <SaveForm
      title="New item"
      hint="The item starts pending. Add its board, route and prices on the item page, then approve it."
      state={create}
      onSave={submit}
      onCancel={onDone}
      quiet
      save="Create item"
      saving="Creating…"
    >
      {!fixedCustomer && (
        <FieldBox id="new-spec-customer" label="Customer">
          <CustomerPicker
            id="new-spec-customer"
            value={customerCode}
            onChange={setCustomerCode}
            allowNone={false}
            customersOnly
            placeholder="Choose a customer"
          />
        </FieldBox>
      )}
      <InputField
        id="new-spec-description"
        label="Description"
        autoFocus={!!fixedCustomer}
        value={description}
        placeholder="RSC shipper, 1 colour"
        onValue={setDescription}
      />
      <InputField
        id="new-spec-ref"
        label={CUSTOMER_REF_LABEL}
        hint={CUSTOMER_REF_HINT}
        value={customerRef}
        placeholder="e.g. BOX32"
        onValue={setCustomerRef}
      />
      <FieldBox
        id="new-spec-style"
        label="Style and flute"
        hint="A style brings its standard route."
      >
        <Choice
          value={styleId}
          onChange={setStyleId}
          options={[
            [NONE, "No style yet"],
            ...styles
              .filter((s) => s.live)
              .map(
                (s) =>
                  [
                    String(s.id),
                    `${s.styleNo} ${s.fluteCode}${s.description ? ` · ${s.description}` : ""}`,
                  ] as const,
              ),
          ]}
          id="new-spec-style"
          className="w-full"
        />
      </FieldBox>
      <div className="grid grid-cols-3 gap-3">
        {(["length", "width", "depth"] as const).map((dim) => (
          <Field key={dim}>
            <FieldLabel htmlFor={`new-spec-${dim}`} className="capitalize">
              {dim} (in)
            </FieldLabel>
            <Input
              id={`new-spec-${dim}`}
              value={size[dim]}
              onChange={(e) => setSize((s) => ({ ...s, [dim]: e.target.value }))}
            />
          </Field>
        ))}
      </div>
    </SaveForm>
  );
}
