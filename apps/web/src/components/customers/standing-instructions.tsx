import { useAtomValue } from "@effect/atom-react";
import type { Customer, CustomerCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { ClipboardListIcon, PencilIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import {
  customerAtom,
  customerKeys,
  customersListKey,
  updateCustomerMutation,
} from "@/rpc/customers";
import { sayCustomerError } from "./customer-meta";
import { FormDialog } from "./record-dialogs";
import { boxesFor, DialogForm } from "./record-form";

/** A note only the driver sees: the trip sheet and the driver's screen, never the BOL. */
export const DRIVER_NOTE_HINT =
  "On the trip sheet and the driver's screen, and copied to each new BOL. Never printed on the BOL, so the receiver doesn't see it.";
export const DRIVER_NOTE_PLACEHOLDER = "e.g. Back in on the left, watch the low wire";

export const STANDING_INSTRUCTIONS_HINT =
  "Apply to every order and delivery: shown on the customer's orders, printed on every BOL and shown to the driver. Something for one item only (overhang, pallet quantity, straps) goes on the item's Packing.";

export const STANDING_INSTRUCTIONS_PLACEHOLDER =
  "e.g. Call 30 minutes before arriving. Dock open 7 to 11 only. Shrink-wrap every pallet.";

/**
 * The customer record's "Standing instructions" panel: its `deliveryInstructions`, editable in
 * place with `sales.edit`.
 */
export function StandingInstructionsPanel({
  customer,
  canEdit,
}: {
  readonly customer: Customer;
  readonly canEdit: boolean;
}) {
  const text = customer.deliveryInstructions.trim();
  return (
    <Panel
      title="Standing instructions"
      description="Apply to every order and delivery"
      action={canEdit ? <EditStandingInstructions customer={customer} /> : undefined}
    >
      {text ? (
        <p className="text-[13px] leading-relaxed whitespace-pre-line">{text}</p>
      ) : (
        <p className="text-muted-foreground text-[13px] leading-relaxed">
          None yet. Add what this customer wants on every order, like how pallets are wrapped or
          when their dock is open.
        </p>
      )}
      <p className="text-muted-foreground mt-3 text-xs">
        Printed on every BOL and shown on orders and to the driver. For one item only, use the
        item's Packing.
      </p>
    </Panel>
  );
}

/**
 * The customer's standing instructions as a note on an order, or nothing when there are none.
 * `compact` puts them on one line with a short label (order entry).
 */
export function StandingInstructionsNote({
  text,
  compact = false,
}: {
  readonly text: string;
  readonly compact?: boolean;
}) {
  if (!text.trim()) return null;
  if (compact) {
    return (
      <p className="flex gap-1.5 text-sm" data-testid="standing-instructions">
        <ClipboardListIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0 whitespace-pre-line">
          <span className="text-muted-foreground">Standing instructions: </span>
          {text.trim()}
        </span>
      </p>
    );
  }
  return (
    <div
      className="bg-muted/60 flex gap-2.5 rounded-lg px-3 py-2.5 text-sm"
      data-testid="standing-instructions"
    >
      <ClipboardListIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="text-muted-foreground text-xs font-medium">
          Customer's standing instructions (every order)
        </div>
        <p className="whitespace-pre-line">{text.trim()}</p>
      </div>
    </div>
  );
}

/** `StandingInstructionsNote` for an account by code, for staff who may read the account. */
export function CustomerStandingInstructions({ code }: { readonly code: string }) {
  return <StandingInstructionsNote text={useStandingInstructions(code)} />;
}

/** An account's standing instructions; "" while loading, and for staff who may not read it. */
export function useStandingInstructions(code: string): string {
  const allowed = useAccess().canCall("getCustomer");
  const result = useAtomValue(queryIf(allowed, () => customerAtom(code as CustomerCode)));
  return (AsyncResult.isSuccess(result) && result.value?.deliveryInstructions) || "";
}

const InstructionsForm = Schema.Struct({ instructions: Schema.String });

const { Area } = boxesFor<typeof InstructionsForm.Type>();

function EditStandingInstructions({ customer }: { readonly customer: Customer }) {
  const some = customer.deliveryInstructions.trim() !== "";
  return (
    <FormDialog
      trigger={
        // Not "Edit": the record's header already has an Edit button for the whole account.
        <Button variant="ghost" size="sm" className="-my-1 h-7">
          {some ? <PencilIcon /> : <PlusIcon />}
          {some ? "Change" : "Add"}
        </Button>
      }
      title="Standing instructions"
      hint={customer.name}
    >
      {(close) => <InstructionsFields customer={customer} onDone={close} />}
    </FormDialog>
  );
}

function InstructionsFields({
  customer,
  onDone,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
}) {
  const save = useSave(
    updateCustomerMutation,
    [customerKeys(customer.code).record, customersListKey],
    sayCustomerError,
  );
  const form = useAppForm({
    defaultValues: { instructions: customer.deliveryInstructions },
    validators: { onChange: Schema.toStandardSchemaV1(InstructionsForm) },
    onSubmit: async ({ value }) => {
      const deliveryInstructions = value.instructions.trim();
      if (!(await save.run({ code: customer.code, deliveryInstructions }))) return;
      toast.success("Standing instructions saved");
      onDone();
    },
  });
  return (
    <DialogForm form={form} error={save.error} onCancel={onDone} save="Save">
      <Area
        name="instructions"
        label="Standing instructions"
        description={STANDING_INSTRUCTIONS_HINT}
        placeholder={STANDING_INSTRUCTIONS_PLACEHOLDER}
        rows={4}
        autoFocus
      />
    </DialogForm>
  );
}
