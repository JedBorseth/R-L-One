import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { SpecDetail, SpecStatus, SpecVersionSummary } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CheckIcon,
  ChevronDownIcon,
  GitBranchPlusIcon,
  ShoppingCartIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AskStaff } from "@/components/asks/ask-staff";
import { Choice } from "@/components/choice";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { NONE } from "@/components/estimating/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { qty } from "@/lib/format";
import { lostReasonsAtom } from "@/rpc/quote-workflow";
import { raiseSpecVersionMutation, setSpecStatusMutation, specsKey } from "@/rpc/specs";
import { stockKey } from "@/rpc/stock";
import { specStatusLabel } from "./spec-format";
import type { Readiness } from "./spec-readiness";
import { stockToCarry } from "./spec-stock";

/**
 * The status moves the menu offers beside Approve, as the server allows them
 * (`transitions` in SpecRepo). Approval has its own button; a first order makes a spec live.
 */
const menuMoves: Record<SpecStatus, ReadonlyArray<{ to: SpecStatus; label: string }>> = {
  pending: [
    { to: "unapproved", label: "Mark unapproved" },
    { to: "dead", label: "Mark dead (lost)" },
  ],
  unapproved: [
    { to: "pending", label: "Back to pending" },
    { to: "dead", label: "Mark dead (lost)" },
  ],
  approved: [
    { to: "unapproved", label: "Back to unapproved" },
    { to: "dead", label: "Mark dead (lost)" },
  ],
  live: [{ to: "dead", label: "Mark dead (lost)" }],
  dead: [{ to: "pending", label: "Revive as pending" }],
};

type Open = "approve" | "version" | "dead" | null;

/**
 * Approve, New version and the other status moves, on the item page and in the Items list's
 * quick look. Shown on
 * the latest version of a current spec to staff who may set its status (Sales and
 * Quoting today); Approve only to those who may approve prices (`quotes.approve`).
 */
export function SpecStatusActions({
  spec,
  checks,
}: {
  readonly spec: SpecDetail;
  readonly checks: ReadonlyArray<Readiness>;
}) {
  const { can, canCall } = useAccess();
  const setStatus = useAtomSet(setSpecStatusMutation, { mode: "promiseExit" });
  const [open, setOpen] = useState<Open>(null);
  const [pending, setPending] = useState(false);
  /** The status just moved from: the buttons wait until the item shows its new one. */
  const [movedFrom, setMovedFrom] = useState<SpecStatus | null>(null);
  if (movedFrom !== null && movedFrom !== spec.status) setMovedFrom(null);
  const busy = pending || movedFrom !== null;
  if (spec.archived || spec.versionNo !== spec.latestVersion) return null;
  const canSetStatus = canCall("setSpecStatus");
  // Approving prices needs `quotes.approve`, as approving a quote does.
  const approvable =
    canSetStatus &&
    can("quotes.approve") &&
    (spec.status === "pending" || spec.status === "unapproved");
  // Whoever enters orders or works on items meets one that waits for approval.
  const waitsForOther =
    !can("quotes.approve") &&
    (canSetStatus || canCall("enterSalesOrder")) &&
    (spec.status === "pending" || spec.status === "unapproved");
  const canRaise =
    canCall("raiseSpecVersion") && (spec.status === "approved" || spec.status === "live");
  const moves = canSetStatus ? menuMoves[spec.status] : [];
  const missing = checks.filter((c) => !c.ok);
  // Stock of the version this one replaces, which approving it can bring across.
  const carry = canCall("moveSpecVersionStock") ? stockToCarry(spec) : null;

  const move = async (to: SpecStatus) => {
    setPending(true);
    const exit = await setStatus({
      payload: { specNo: spec.specNo, versionNo: spec.versionNo, status: to },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      setMovedFrom(spec.status);
      toast.success(`Item ${itemNumber(spec.specNo, spec.versionNo)} is ${specStatusLabel[to]}`);
    } else toast.error("Couldn't change the status", { description: describeExit(exit) });
  };

  return (
    <>
      {approvable && (
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            missing.length === 0 && carry === null ? void move("approved") : setOpen("approve")
          }
        >
          <CheckIcon />
          Approve
        </Button>
      )}
      {waitsForOther && <AskStaff kind="approveItem" recordKey={spec.specNo} says="Approving it" />}
      {canRaise && (
        <Button size="sm" variant="outline" onClick={() => setOpen("version")}>
          <GitBranchPlusIcon />
          New version
        </Button>
      )}
      {moves.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" disabled={busy}>
              Change status
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {moves.map((m) => (
              <DropdownMenuItem
                key={m.to}
                onSelect={() => (m.to === "dead" ? setOpen("dead") : void move(m.to))}
              >
                {m.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog open={open === "approve"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          {open === "approve" && (
            <ApproveForm spec={spec} missing={missing} carry={carry} onDone={() => setOpen(null)} />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={open === "version"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          {open === "version" && <NewVersionForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open === "dead"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          {open === "dead" && <DeadForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** New order for the item. Only an approved or live one can be ordered (go-live questionnaire Q5). */
export function SpecOrderButton({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const orderable =
    canCall("enterSalesOrder") &&
    !spec.archived &&
    (spec.status === "approved" || spec.status === "live");
  if (!orderable) return null;
  return (
    <Button size="sm" asChild>
      <Link to="/orders/new" search={{ customer: spec.customerCode, spec: spec.specNo }}>
        <ShoppingCartIcon />
        New order
      </Link>
    </Button>
  );
}

/**
 * Approval that asks first: with something missing (refused without prices, a warning for the
 * rest), or when the version it replaces has stock that can come across to it.
 */
function ApproveForm({
  spec,
  missing,
  carry,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly missing: ReadonlyArray<Readiness>;
  /** The version before this one, when it holds free stock the user may move. */
  readonly carry: SpecVersionSummary | null;
  readonly onDone: () => void;
}) {
  const setStatus = useAtomSet(setSpecStatusMutation, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transferStock, setTransferStock] = useState(false);
  const blocked = missing.some((c) => c.blocks);
  const thisNo = itemNumber(spec.specNo, spec.versionNo);
  const carryNo = carry === null ? "" : itemNumber(spec.specNo, carry.versionNo);

  const approve = async () => {
    setPending(true);
    setError(null);
    const moving = carry !== null && transferStock;
    const exit = await setStatus({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        status: "approved",
        ...(moving ? { transferStock: true } : {}),
      },
      reactivityKeys: moving ? [specsKey, stockKey] : [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(
      `Item ${thisNo} is Approved`,
      moving ? { description: `The stock of ${carryNo} moved to it.` } : undefined,
    );
    onDone();
  };

  return (
    <>
      <DialogHead title={<>Approve item {thisNo}?</>}>
        {missing.length === 0
          ? `${carryNo}, the version it replaces, has stock.`
          : blocked
            ? "It can't be approved until these are done:"
            : "It can be approved, but check these first:"}
      </DialogHead>
      <ul className="space-y-2">
        {missing.map((c) => (
          <li key={c.key} className="flex items-start gap-2 text-sm">
            <TriangleAlertIcon
              className={
                c.blocks
                  ? "text-critical-ink mt-0.5 size-4 shrink-0"
                  : "text-warning-ink mt-0.5 size-4 shrink-0"
              }
              aria-hidden
            />
            <span>
              <span className="font-medium">{c.label}.</span>{" "}
              <span className="text-muted-foreground">{c.why}</span>
            </span>
          </li>
        ))}
      </ul>
      {carry !== null && !blocked && (
        <div>
          <Label className="font-normal">
            <Checkbox
              checked={transferStock}
              onCheckedChange={(v) => setTransferStock(v === true)}
            />
            Move the {qty(carry.freeStock)} in stock on {carryNo} to {thisNo}
          </Label>
          <p className="text-muted-foreground mt-1 text-xs">
            For stock that is good as the new version. Left unticked, it stays on {carryNo}
            {carry.stock > carry.freeStock ? ", as stock held for a job does either way" : ""}; it
            can be moved later from the item's Stock panel.
          </p>
        </div>
      )}
      <Refusal message={error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        locked={pending}
        save={pending ? "Approving…" : missing.length === 0 ? "Approve" : "Approve anyway"}
        disabled={pending || blocked}
        onSave={approve}
      />
    </>
  );
}

/** A new pending version of an approved or live spec, to change it. */
function NewVersionForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const raise = useAtomSet(raiseSpecVersionMutation, { mode: "promiseExit" });
  const current = spec.versions.find((v) => v.versionNo === spec.versionNo);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  useSavingDialog(pending);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason.trim()) {
      setError("Say why the item is changing.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await raise({
      payload: { specNo: spec.specNo, versionReason: reason.trim() },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(`${itemNumber(exit.value.specNo, exit.value.versionNo)} raised`, {
      description: "Pending: edit it.",
    });
    onDone();
    void navigate({
      to: "/specs/$specNo",
      params: { specNo: String(spec.specNo) },
      search: {},
    });
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(submit)}>
      <DialogHead title={<>New version of item {spec.specNo}</>}>
        {itemNumber(spec.specNo, spec.versionNo)} stays as it was approved, with its orders. The new
        version starts pending as a copy of it, ready to change and approve.
      </DialogHead>
      <InputField
        id="version-reason"
        label="Reason"
        hint="Kept in the version list."
        autoFocus
        value={reason}
        placeholder="Customer asked for a deeper box"
        onValue={setReason}
      />
      {current !== undefined && current.stock > 0 && (
        <p className="text-muted-foreground text-sm">
          The {qty(current.stock)} in stock stays on {itemNumber(spec.specNo, spec.versionNo)}.
          {current.freeStock === current.stock
            ? " Approving the new version offers to move it across."
            : current.freeStock > 0
              ? ` Approving the new version offers to move the ${qty(current.freeStock)} not held for a job across.`
              : " It is all held for jobs, so none of it moves to the new version."}
        </p>
      )}
      <Refusal message={error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        locked={pending}
        save={pending ? "Raising…" : "Raise version"}
        disabled={pending}
      />
    </form>
  );
}

/** Dead: the quote was lost, with an optional reason (Setup › Codes, lost reasons). */
function DeadForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const setStatus = useAtomSet(setSpecStatusMutation, { mode: "promiseExit" });
  const reasons = AsyncResult.getOrElse(useAtomValue(lostReasonsAtom), () => []);
  const [reason, setReason] = useState(NONE);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setPending(true);
    setError(null);
    const exit = await setStatus({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        status: "dead",
        ...(reason === NONE ? {} : { lostReasonCode: reason }),
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(`Item ${itemNumber(spec.specNo, spec.versionNo)} is Dead`);
    onDone();
  };

  return (
    <>
      <DialogHead title={<>Mark item {itemNumber(spec.specNo, spec.versionNo)} dead?</>}>
        A dead item cannot be ordered. It can be revived as pending later.
      </DialogHead>
      <Field>
        <FieldLabel htmlFor="lost-reason">Lost reason</FieldLabel>
        <Choice
          value={reason}
          onChange={setReason}
          options={[
            [NONE, "No reason given"],
            ...reasons.map((r) => [r.code, r.description || r.code] as const),
          ]}
          id="lost-reason"
          className="w-full"
        />
      </Field>
      <Refusal message={error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        locked={pending}
        save={pending ? "Saving…" : "Mark dead"}
        destructive
        disabled={pending}
        onSave={submit}
      />
    </>
  );
}
