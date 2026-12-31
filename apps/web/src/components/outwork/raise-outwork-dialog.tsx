import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { IsoDate, type QuotedOutwork, type Supplier } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { FieldShell, useAppForm, useFieldContext, useFormDirty } from "@/components/form";
import { describeFailure } from "@/components/production/status";
import { dayPassedText } from "@/components/purchasing/order-checks";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { formatInteger } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { queryIf } from "@/rpc/allowed";
import {
  outsideProcessContractsAtom,
  outsideProcessesAtom,
  outworkKeys,
  outworkQuery,
  raiseLineOrderAtom,
  raiseOutworkOrderAtom,
} from "@/rpc/outwork";
import { machinesAtom, worksOrderQuery } from "@/rpc/production";
import { suppliersAtom } from "@/rpc/suppliers";
import { quotedStart } from "./quoted-start";
import { type StepSheets, stepSheets } from "./step-sheets";

/** What the purchase order is for: one step of a job, or an order line's whole item. */
export type OutworkTarget =
  | {
      readonly kind: "step";
      readonly operationId: number;
      readonly woNo: number;
      readonly seq: number;
      /** Null for a step planned in-house until now. */
      readonly processCode: string | null;
      readonly quantity: number;
      readonly itemText: string;
    }
  | {
      readonly kind: "line";
      readonly salesOrderLineId: number;
      readonly orderNo: number;
      readonly lineNo: number;
      readonly quantity: number;
      readonly itemText: string;
      /** The line has a job on file, which comes off the plan. */
      readonly hasJob: boolean;
    };

const required = (message: string) => Schema.String.check(Schema.isMinLength(1, { message }));

const RaiseForm = Schema.Struct({
  processCode: Schema.String,
  supplierCode: required("Choose the supplier"),
  description: Schema.String,
  supplierRef: Schema.String,
  quantity: Schema.Number.annotate({ message: "Enter the quantity" }).check(
    Schema.isGreaterThan(0, { message: "Enter the quantity" }),
  ),
  unitCode: Schema.String,
  price: Schema.Number.annotate({ message: "Enter the price" }).check(
    Schema.isGreaterThanOrEqualTo(0, { message: "A price can't be negative" }),
  ),
  dueOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the day it is due back" }),
  ),
  shipping: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0, { message: "A charge can't be negative" }),
    ),
  ),
  notes: Schema.String,
});

const units = [
  { value: "EAC", label: "Each" },
  { value: "THO", label: "Per 1,000" },
  { value: "LOT", label: "Whole lot" },
];

/** What the order still needs, in the form's order: "Still needed: the price and the due-back date." */
const stillNeeded = (value: RaiseValues): string | null => {
  const needs = [
    value.supplierCode === "" ? "the supplier" : null,
    value.quantity === undefined || !(value.quantity > 0) ? "the quantity" : null,
    value.price === undefined || !(value.price >= 0) ? "the price" : null,
    value.dueOn === "" ? "the day it is due back" : null,
  ].filter((n): n is string => n !== null);
  if (needs.length === 0) return null;
  const last = needs.at(-1);
  return `Still needed: ${needs.length === 1 ? last : `${needs.slice(0, -1).join(", ")} and ${last}`}.`;
};

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/** Raises the subcontract purchase order for a job step, or for a whole order line. */
export function RaiseOutworkDialog({
  target,
  onClose,
}: {
  /** Null closes the dialog. */
  readonly target: OutworkTarget | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[560px]">
        {target?.kind === "step" && <RaiseStepForm target={target} onDone={onClose} />}
        {target?.kind === "line" && (
          <RaiseOutworkForm target={target} sheets={null} quoted={null} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A step's order, once the job says whether the supplier gets sheets or cut boxes. */
function RaiseStepForm({
  target,
  onDone,
}: {
  readonly target: Extract<OutworkTarget, { kind: "step" }>;
  readonly onDone: () => void;
}) {
  const job = useAtomValue(worksOrderQuery(target.woNo));
  const machines = useAtomValue(machinesAtom);
  const { canCall } = useAccess();
  const outwork = useAtomValue(
    queryIf(canCall("listOutwork"), () => outworkQuery({ woNo: target.woNo })),
  );
  const suppliers = useAtomValue(suppliersAtom);
  // Worked out once: a colleague's booking must not change the form under somebody typing.
  const [sheets, setSheets] = useState<StepSheets | null | undefined>(undefined);
  useEffect(() => {
    if (sheets !== undefined || AsyncResult.isInitial(job) || AsyncResult.isInitial(machines)) {
      return;
    }
    setSheets(
      AsyncResult.isSuccess(job) && AsyncResult.isSuccess(machines)
        ? stepSheets(job.value, target.operationId, machines.value)
        : null,
    );
  }, [sheets, job, machines, target.operationId]);
  // What the quote priced it at fills the form, so it waits for that and for the suppliers.
  if (sheets === undefined || AsyncResult.isInitial(outwork) || AsyncResult.isInitial(suppliers)) {
    return (
      <div role="status" aria-busy="true" aria-label="Loading">
        <DialogTitle className="sr-only">Purchase order for outwork</DialogTitle>
        <DialogDescription className="sr-only">Loading the job…</DialogDescription>
        <Skeleton className="h-80 rounded-lg" />
      </div>
    );
  }
  const quoted =
    (AsyncResult.isSuccess(outwork) ? (outwork.value ?? []) : []).find(
      (item) => item.operationId === target.operationId && item.quoted !== null,
    )?.quoted ?? null;
  return <RaiseOutworkForm target={target} sheets={sheets} quoted={quoted} onDone={onDone} />;
}

interface RaiseValues {
  processCode: string;
  supplierCode: string;
  description: string;
  supplierRef: string;
  quantity: number | undefined;
  unitCode: string;
  price: number | undefined;
  dueOn: string;
  shipping: number | undefined;
  notes: string;
}

function RaiseOutworkForm({
  target,
  sheets,
  quoted,
  onDone,
}: {
  readonly target: OutworkTarget;
  /** The sheets the supplier works on, for a step before the job is cut; else null. */
  readonly sheets: StepSheets | null;
  /** What the job's quote priced the work at, for a step it did. */
  readonly quoted: QuotedOutwork | null;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const raiseStep = useAtomSet(raiseOutworkOrderAtom, { mode: "promiseExit" });
  const raiseLine = useAtomSet(raiseLineOrderAtom, { mode: "promiseExit" });
  const processes = AsyncResult.getOrElse(useAtomValue(outsideProcessesAtom), () => []);
  const { buying } = useCadRates();
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const [start] = useState(() =>
    quoted === null ? null : quotedStart(quoted, target.quantity, sheets, suppliers),
  );
  // Priced for each piece on the quote, so ordered in pieces though they go out as sheets.
  const inPieces = start !== null && start.unitCode === "EAC";
  const contracts = AsyncResult.getOrElse(useAtomValue(outsideProcessContractsAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  const step = target.kind === "step";
  /**
   * The open PO a step is called off against (WIPm007): the blanket PO of the supplier's
   * contract for the process, when it names an RL One PO number.
   */
  const blanketOf = (processCode: string, supplierCode: string): number | null => {
    if (!step) return null;
    const contract = contracts.find(
      (c) => c.processCode === processCode && c.supplierCode === supplierCode,
    );
    const no = Number(contract?.blanketPo.trim() ?? "");
    return contract && Number.isInteger(no) && no > 0 ? no : null;
  };
  const [useBlanket, setUseBlanket] = useState(true);

  const defaultValues: RaiseValues = {
    processCode: target.kind === "step" ? (target.processCode ?? "") : "",
    supplierCode: start?.supplierCode ?? "",
    description: "",
    supplierRef: "",
    quantity:
      start?.quantity ?? sheets?.sheets ?? (target.quantity > 0 ? target.quantity : undefined),
    unitCode: start?.unitCode ?? "EAC",
    price: start?.price,
    dueOn: "",
    shipping: start?.shipping,
    notes: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(RaiseForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const order = {
        supplierCode: value.supplierCode,
        quantity: value.quantity ?? 0,
        unitCode: value.unitCode,
        price: value.price ?? 0,
        dueOn: toIsoDate(value.dueOn),
        ...(value.description.trim() ? { description: value.description.trim() } : {}),
        ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
      };
      const blanketPoNo = useBlanket ? blanketOf(value.processCode, value.supplierCode) : null;
      const exit =
        target.kind === "step"
          ? await raiseStep({
              payload: {
                operationId: target.operationId,
                ...(value.processCode ? { outsideProcessCode: value.processCode } : {}),
                ...(blanketPoNo === null ? {} : { blanketPoNo }),
                // One lot is not a count of sheets, but the work is still on sheets.
                ...(sheets === null
                  ? {}
                  : inPieces
                    ? { onSheets: sheets.sheets }
                    : { inSheets: true }),
                ...(value.shipping ? { shipping: value.shipping } : {}),
                ...order,
              },
              reactivityKeys: outworkKeys,
            })
          : await raiseLine({
              payload: {
                salesOrderLineId: target.salesOrderLineId,
                ...order,
                ...(value.supplierRef.trim() ? { supplierRef: value.supplierRef.trim() } : {}),
              },
              reactivityKeys: outworkKeys,
            });
      if (Exit.isSuccess(exit)) {
        const { poNo } = exit.value;
        toast.success(blanketPoNo === null ? `PO ${poNo} raised` : `Called off on PO ${poNo}`, {
          description: `With ${exit.value.supplierName}`,
          action: {
            label: "Open",
            onClick: () => navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } }),
          },
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  /**
   * Fills the supplier, unit and price from the process's supplier contract: the given
   * supplier's, or else the preferred one's (or the only one's). Costs hidden from the user
   * (`costs.view`) leave the price alone.
   */
  const fillFromContract = (processCode: string, supplierCode?: string) => {
    if (!step || processCode === "") return;
    const ofProcess = contracts.filter((c) => c.processCode === processCode);
    const contract =
      supplierCode !== undefined
        ? ofProcess.find((c) => c.supplierCode === supplierCode)
        : (ofProcess.find((c) => c.preferred) ??
          (ofProcess.length === 1 ? ofProcess[0] : undefined));
    if (!contract) return;
    if (supplierCode === undefined) form.setFieldValue("supplierCode", contract.supplierCode);
    form.setFieldValue("unitCode", contract.unitCode);
    if (contract.cost !== null) form.setFieldValue("price", contract.cost);
  };
  // A step that already names its process starts from its contract, once they have loaded.
  const filled = useRef(false);
  useEffect(() => {
    // The quote's own supplier and price come before the usual contract's.
    if (filled.current || start !== null || contracts.length === 0) return;
    filled.current = true;
    if (form.getFieldValue("supplierCode") === "") {
      fillFromContract(form.getFieldValue("processCode"));
    }
  });
  const unitOptions = [
    ...units,
    ...[...new Set(contracts.map((c) => c.unitCode))]
      .filter((code) => !units.some((u) => u.value === code))
      .map((code) => ({ value: code, label: code })),
  ];

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>
          {step ? "Purchase order for outwork" : "Buy the whole item from a supplier"}
        </DialogTitle>
        <DialogDescription>
          {target.kind === "step" ? (
            <>
              Step {target.seq} of job {target.woNo}, {formatInteger(target.quantity)} to do. The
              step comes off the plan, and is complete when the work is received on this order.
            </>
          ) : (
            <>
              Order {target.orderNo}, line {target.lineNo}. The goods come into stock for this line
              {target.hasJob ? ", and its job comes off the plan." : "."}
            </>
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {quoted !== null && (
          <p role="note" className="bg-muted/60 rounded-lg px-3 py-2 text-sm">
            Filled in from the quote: {quoted.label}
            {quoted.supplier === "" ? "" : `, ${quoted.supplier}`}.
            {start?.check ? ` ${start.check}` : ""}
          </p>
        )}
        {step && (
          <form.AppField
            name="processCode"
            listeners={{ onChange: ({ value }) => fillFromContract(value) }}
          >
            {(f) => (
              <f.SelectField
                label="What they do"
                placeholder="Choose the process"
                options={processes.map((p) => ({ value: p.code, label: p.description || p.code }))}
              />
            )}
          </form.AppField>
        )}
        <form.AppField
          name="supplierCode"
          listeners={{
            onChange: ({ value }) => fillFromContract(form.getFieldValue("processCode"), value),
          }}
        >
          {() => <SupplierField />}
        </form.AppField>
        {step && (
          <form.Subscribe
            selector={(st) => [st.values.processCode, st.values.supplierCode] as const}
          >
            {([processCode, supplierCode]) => {
              const blanket = blanketOf(processCode, supplierCode);
              return (
                blanket !== null && (
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="outwork-blanket"
                      checked={useBlanket}
                      onCheckedChange={(checked) => setUseBlanket(checked === true)}
                    />
                    <Label htmlFor="outwork-blanket" className="font-normal">
                      Call off against blanket PO {blanket}
                    </Label>
                  </div>
                )
              );
            }}
          </form.Subscribe>
        )}
        <form.AppField name="description">
          {(f) => (
            <f.TextField
              label="Description"
              placeholder={step ? `The process and ${target.itemText}` : target.itemText}
              description="Leave blank to use the part and its description."
            />
          )}
        </form.AppField>
        {!step && (
          <form.AppField name="supplierRef">
            {(f) => (
              <f.TextField
                label="Supplier's part ref."
                description="The supplier's own code for the item, printed on the PO. Blank takes the one on file."
              />
            )}
          </form.AppField>
        )}
        <div className="grid grid-cols-3 gap-4">
          <form.AppField name="quantity">
            {(f) => (
              <f.NumberField
                label={
                  sheets === null
                    ? "Quantity"
                    : inPieces
                      ? "Quantity (pieces)"
                      : "Quantity (sheets)"
                }
                min={0}
                step="any"
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.supplierCode}>
            {(supplierCode) => (
              <form.AppField name="price">
                {(f) => (
                  <f.NumberField
                    label="Price"
                    min={0}
                    step="any"
                    placeholder="0.00"
                    twin={cadTwin(buying(suppliers.find((s) => s.code === supplierCode)))}
                  />
                )}
              </form.AppField>
            )}
          </form.Subscribe>
          <form.AppField name="unitCode">
            {(f) => <f.SelectField label="Priced" options={unitOptions} />}
          </form.AppField>
        </div>
        {step && (
          <p className="text-muted-foreground -mt-2 text-xs">
            {sheets !== null && (
              <>
                This step comes before the job is cut, so the supplier gets{" "}
                {formatInteger(sheets.sheets)} sheets, {formatInteger(sheets.numberUp)} up, which
                make {formatInteger(sheets.makes)}. The PO says the sheet's size and board.{" "}
              </>
            )}
            However the supplier counts it (sheets, boxes, or 1 lot), the order covers all{" "}
            {formatInteger(target.quantity)} still to do.
          </p>
        )}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <form.AppField name="dueOn">
            {(f) => <f.TextField label="Due back" type="date" />}
          </form.AppField>
          {step && (
            <form.AppField name="shipping">
              {(f) => <f.NumberField label="Shipping" min={0} step="any" placeholder="none" />}
            </form.AppField>
          )}
        </div>
        <form.Subscribe selector={(s) => dayPassedText(s.values.dueOn)}>
          {(text) =>
            text !== null && (
              <p role="status" className="text-warning-ink -mt-2 text-sm">
                {text}
              </p>
            )
          }
        </form.Subscribe>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={2}
              placeholder="Optional"
              description="Printed on the supplier's copy of the PO."
            />
          )}
        </form.AppField>
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {serverError}
        </div>
      )}

      <DialogFooter className="sm:items-center">
        <form.Subscribe selector={(s) => stillNeeded(s.values)}>
          {(text) =>
            text !== null && (
              <p role="status" className="text-muted-foreground text-sm sm:mr-auto">
                {text}
              </p>
            )
          }
        </form.Subscribe>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Raise purchase order</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Who does the work: outworkers first, then every other supplier. */
function SupplierField() {
  const field = useFieldContext<string>();
  return (
    <FieldShell label="Supplier">
      <SupplierSelect
        id={field.name}
        value={field.state.value}
        first={isOutworker}
        onChange={(code) => {
          field.handleChange(code);
          field.handleBlur();
        }}
      />
    </FieldShell>
  );
}

const isOutworker = (s: Supplier) => s.isOutworker;
