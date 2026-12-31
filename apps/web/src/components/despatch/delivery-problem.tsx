import { useAtomSet } from "@effect/atom-react";
import { DELIVERY_OUTCOME_LABELS, type DespatchDetail, RECEIPT_NOTE_MAX } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { TriangleAlertIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { RaiseComplaintButton } from "@/components/complaints/complaints";
import { CustomerReturnLink, InvoiceLink } from "@/components/links";
import { ReasonDialog } from "@/components/reason-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { deliveryProblemKeys, resolveDeliveryProblemAtom } from "@/rpc/despatch";

const HANDLED = {
  return: "the goods came back, and the return is credited or needs no credit",
  credit: "a credit note is raised",
  invoice: "the invoice was lowered to what arrived",
  no_action: "nothing more needed",
} as const;

/**
 * On a BOL whose delivery went wrong (docs/transport.md, "Deliveries with a problem"): what is
 * left to do about it, or how it was dealt with.
 */
export function DeliveryProblemPanel({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const { canCall } = useAccess();
  const resolve = useAtomSet(resolveDeliveryProblemAtom, { mode: "promiseExit" });
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = d.deliveryProblem;
  if (problem === null) return null;
  const pending = d.invoiceStatus === "pending";
  const mayResolve = canCall("resolveDeliveryProblem");
  const { resolution, returnsToCredit: toCredit } = problem;

  const save = async (note: string | null): Promise<string | null> => {
    setBusy(true);
    const exit = await resolve({
      payload: { despatchNo: d.despatchNo, note },
      reactivityKeys: deliveryProblemKeys,
    });
    setBusy(false);
    return Exit.isFailure(exit) ? (describeExit(exit) ?? "Could not save it") : null;
  };

  if (problem.handled !== null)
    return (
      <section
        aria-label="Delivery problem"
        className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
      >
        <div className="grid gap-0.5">
          <p>
            <span className="font-medium">Delivery problem dealt with:</span>{" "}
            {HANDLED[problem.handled]}
            {resolution && <> ({resolution.note})</>}
          </p>
          {resolution && (
            <p className="text-muted-foreground text-xs">
              {dateTime(resolution.at)}
              {resolution.by && <> · by {resolution.by}</>}
            </p>
          )}
        </div>
        {resolution && mayResolve && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const failed = await save(null);
              if (failed) toast.error(failed);
              else toast.success("Delivery problem open again");
            }}
          >
            Open again
          </Button>
        )}
      </section>
    );

  return (
    <section
      aria-label="Delivery problem"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-1 gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="grid gap-1">
          <p>
            <span className="font-medium">{DELIVERY_OUTCOME_LABELS[problem.outcome]}:</span>{" "}
            {problem.note}
          </p>
          {toCredit.length > 0 ? (
            <p>
              The goods came back on return{" "}
              {toCredit.map((returnNo, i) => (
                <Fragment key={returnNo}>
                  {i > 0 && ", "}
                  <CustomerReturnLink returnNo={returnNo} />
                </Fragment>
              ))}
              , not credited yet. Open it to credit the customer, or to say why it needs no credit.
            </p>
          ) : problem.stillBilled && d.invoiceNo !== null ? (
            <p>
              Nobody accepted the load, but invoice <InvoiceLink invoiceNo={d.invoiceNo} /> still
              bills part of it, such as its pallets.{" "}
              {pending ? "Lower the rest with Edit" : "Credit the rest"}, or say why it stays.
            </p>
          ) : d.invoiceNo === null ? (
            <p>Record a return. If it doesn't need one, say why.</p>
          ) : (
            <p>
              {pending ? (
                <>
                  Invoice <InvoiceLink invoiceNo={d.invoiceNo} /> isn't issued yet: open it and
                  press Edit to bill only what arrived. If goods came back, record a return.
                </>
              ) : (
                <>
                  Record a return, or credit <InvoiceLink invoiceNo={d.invoiceNo} />.
                </>
              )}{" "}
              If it needs neither, say why.
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <RaiseComplaintButton
          size="sm"
          about={{
            customerCode: d.customerCode,
            customerName: d.customerName,
            despatchNo: d.despatchNo,
            notes: `${DELIVERY_OUTCOME_LABELS[problem.outcome]}: ${problem.note}`,
          }}
        />
        {mayResolve && toCredit.length === 0 && (
          <Button variant="outline" size="sm" onClick={() => setClosing(true)}>
            Nothing more needed…
          </Button>
        )}
      </div>
      <ReasonDialog
        title={`Nothing more needed for BOL ${d.despatchNo}?`}
        description="It leaves Deliveries with a problem, and its invoice stops warning about it."
        label="Why no return or credit is needed"
        placeholder="e.g. The customer keeps them and pays in full"
        missing="Say why nothing more is needed."
        action="Close the problem"
        maxLength={RECEIPT_NOTE_MAX}
        open={closing}
        onOpenChange={setClosing}
        onSave={async (note) => {
          const failed = await save(note);
          if (!failed) toast.success(`Delivery problem on BOL ${d.despatchNo} closed`);
          return failed;
        }}
      />
    </section>
  );
}
