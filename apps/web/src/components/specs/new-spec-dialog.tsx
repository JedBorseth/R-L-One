import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CustomerCode } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { NONE } from "@/components/estimating/dialog-parts";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { describeExit } from "@/lib/errors";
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

/**
 * Creates a pending spec, for `customerCode` or a customer to pick, and opens it. It asks for
 * what identifies the box; the spec page takes the rest (board, route, prices). A style
 * brings its standard route. With `onCreated` it stays where it is (order entry) and hands
 * the new item's number back instead.
 */
export function NewSpecDialog({
  open,
  onOpenChange,
  customerCode,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly customerCode?: string | undefined;
  readonly onCreated?: ((specNo: string) => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <NewSpecForm
            customerCode={customerCode}
            onCreated={onCreated}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewSpecForm({
  customerCode: fixedCustomer,
  onCreated,
  onDone,
}: {
  readonly customerCode?: string | undefined;
  readonly onCreated?: ((specNo: string) => void) | undefined;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const create = useAtomSet(createSpecMutation, { mode: "promiseExit" });
  const styles = AsyncResult.getOrElse(useAtomValue(stylesAtom({})), () => []);
  const [customerCode, setCustomerCode] = useState<string | null>(fixedCustomer ?? null);
  const [description, setDescription] = useState("");
  const [customerRef, setCustomerRef] = useState("");
  const [styleId, setStyleId] = useState(NONE);
  const [size, setSize] = useState({ length: "", width: "", depth: "" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyDialog(styleId !== NONE || customerCode !== (fixedCustomer ?? null));
  useSavingDialog(pending);

  const submit = async () => {
    if (!customerCode) return setError("Choose the customer.");
    if (!description.trim()) return setError("Describe the product.");
    const length16ths = parseSixteenths(size.length) ?? 0;
    const width16ths = parseSixteenths(size.width) ?? 0;
    const depth16ths = parseSixteenths(size.depth) ?? 0;
    for (const [name, text] of Object.entries(size)) {
      const problem = sizeProblem(text);
      if (problem) return setError(`The ${name}: ${problem}.`);
    }
    const half = halfSize(size.length, size.width);
    if (half) return setError(`${half}.`);
    setPending(true);
    setError(null);
    const exit = await create({
      payload: {
        customerCode: customerCode as CustomerCode,
        description: description.trim(),
        customerRef: customerRef.trim(),
        ...(styleId === NONE ? {} : { styleId: Number(styleId) }),
        length16ths,
        width16ths,
        depth16ths,
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    const specNo = String(exit.value.specNo);
    toast.success(`Item ${specNo} created`, {
      description: onCreated
        ? "Pending: approve it to put it on an order."
        : "Pending: add its board, route and prices.",
    });
    onDone();
    if (onCreated) return onCreated(specNo);
    void navigate({
      to: "/specs/$specNo",
      params: { specNo: String(exit.value.specNo) },
      search: {},
    });
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog may sit inside another form (order entry): this submit is its own.
        e.stopPropagation();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>New item</DialogTitle>
        <DialogDescription>
          The item starts pending. Add its board, route and prices on the item page, then approve
          it.
        </DialogDescription>
      </DialogHeader>
      {!fixedCustomer && (
        <Field>
          <FieldLabel htmlFor="new-spec-customer">Customer</FieldLabel>
          <CustomerPicker
            id="new-spec-customer"
            value={customerCode}
            onChange={setCustomerCode}
            allowNone={false}
            customersOnly
            placeholder="Choose a customer"
          />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="new-spec-description">Description</FieldLabel>
        <Input
          id="new-spec-description"
          autoFocus={!!fixedCustomer}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="RSC shipper, 1 colour"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="new-spec-ref">{CUSTOMER_REF_LABEL}</FieldLabel>
        <Input
          id="new-spec-ref"
          value={customerRef}
          placeholder="e.g. BOX32"
          onChange={(e) => setCustomerRef(e.target.value)}
        />
        <FieldDescription>{CUSTOMER_REF_HINT}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="new-spec-style">Style and flute</FieldLabel>
        <Select value={styleId} onValueChange={setStyleId}>
          <SelectTrigger id="new-spec-style" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>No style yet</SelectItem>
            {styles
              .filter((s) => s.live)
              .map((s) => (
                <SelectItem key={s.id} value={String(s.id)}>
                  {s.styleNo} {s.fluteCode}
                  {s.description ? ` · ${s.description}` : ""}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <FieldDescription>A style brings its standard route.</FieldDescription>
      </Field>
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
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create item"}
        </Button>
      </DialogFooter>
    </form>
  );
}
