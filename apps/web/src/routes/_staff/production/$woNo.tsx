import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  canSendForBoardDecision,
  type JobBoardCosting,
  type JobCosts,
  type JobMargin,
  type JobOperation,
  type MaterialIssue,
  marginPctOf,
  type ProductionBooking,
  type SpecClosure,
  type SpecJoint,
  type WorksOrder,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  CalendarArrowUpIcon,
  CalendarClockIcon,
  CheckIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  ClipboardListIcon,
  DraftingCompassIcon,
  FileCheckIcon,
  FileTextIcon,
  FileWarningIcon,
  FlaskConicalIcon,
  ListOrderedIcon,
  MergeIcon,
  MoreHorizontalIcon,
  PackageCheckIcon,
  PackageIcon,
  PackageOpenIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  RotateCcwIcon,
  ScaleIcon,
  SearchXIcon,
  SplitIcon,
  TagIcon,
  TriangleAlertIcon,
  TruckIcon,
  XCircleIcon,
  ZapIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel, StatusBadge } from "@/components/app/page";
import { RecordTabs } from "@/components/app/record-tabs";
import { ReadyToShipStep, useReadyToShip } from "@/components/despatch/ready-to-ship";
import { JobFloorProblems } from "@/components/floor-problems/job-problems";
import { ItemFlags } from "@/components/item-flags";

import { KitProgressPanel } from "@/components/kits/kit-progress";
import { CustomerLink, DespatchLink, OrderRef, SpecLink } from "@/components/links";
import { OutdatedVersionNotices } from "@/components/orders/item-version-notices";
import { lateFinishText } from "@/components/orders/line-jobs";
import { DateMoveNote } from "@/components/orders/new-date";

import { OutworkPanel } from "@/components/outwork/outwork-panel";

import { noSpeedWork } from "@/components/planning/model";
import { AskForBoard, JobBoardBadge } from "@/components/production/board-status";
import { cadReadyBy, useSetCadReady } from "@/components/production/cad-ready";
import { ARRIVES_CUT_TEXT, arrivesCut } from "@/components/production/docket-facts";

import { JobBoardPanel } from "@/components/production/job-board-panel";
import { JobCustomerSheetsPanel } from "@/components/production/job-customer-sheets";
import {
  BookingsTable,
  formatDateTime,
  LeftoversTable,
  MaterialIssuesTable,
  PalletsTable,
  ReceiptsTable,
} from "@/components/production/job-detail-tables";
import { JobGapsNote } from "@/components/production/job-gaps-note";
import { JobHoldNotice } from "@/components/production/job-hold";
import { JobInksPanel } from "@/components/production/job-inks";
import { JobRollPanel } from "@/components/production/job-roll";
import {
  canCancel,
  canChangeShape,
  canReplan,
  isBookable,
  isRouteEditable,
  needsCloseOut,
  shippedInFull,
} from "@/components/production/job-rules";
import { SampleBadge, sampleText } from "@/components/production/job-sample";
import { JobSplitNotice } from "@/components/production/job-split-notice";
import { JobStatusTable } from "@/components/production/job-status-table";
import { JobTrimPanel } from "@/components/production/job-trim-panel";
import { nextJobStep } from "@/components/production/next-job-step";
import { NoSpeedNotice } from "@/components/production/no-speed";
import { OrderQuantityNotice } from "@/components/production/order-quantity-notice";
import { ReconciliationsPanel } from "@/components/production/reconciliations-panel";
import { RedoBadge, RedoNotice } from "@/components/production/redo";
import { RunningTimers } from "@/components/production/running-timers";
import { JobSheetGaps } from "@/components/production/sheet-gaps-notice";
import {
  DueLabel,
  describeFailure,
  isOutstanding,
  Meter,
  WorksOrderStatusBadge,
} from "@/components/production/status";
import { StepsToItem } from "@/components/production/steps-to-item";
import { ToBookToStock } from "@/components/production/to-book-to-stock";
import {
  JobBoardDecisions,
  SendForBoardDecisionButton,
} from "@/components/purchasing/board-decisions";
import { SetAsideBoardNotice } from "@/components/purchasing/set-aside-board";
import { whoIssuesBoard } from "@/components/purchasing/use-process-decision";
import { RushBadge } from "@/components/rush";
import { MissingSteps } from "@/components/specs/missing-steps";
import { closureLabel, jointLabel } from "@/components/specs/spec-detail";
import type { SplitPalletTarget } from "@/components/stock/split-pallet-dialog";
import { ToolingRepairNotices } from "@/components/tooling/tooling-repair";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoney, price } from "@/lib/format";
import { jobCostGap } from "@/lib/job-cost-gap";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { inchText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { kitProgressQuery } from "@/rpc/kits";
import { salesOrdersKey } from "@/rpc/orders";
import { outworkQuery } from "@/rpc/outwork";
import {
  completeOperationAtom,
  jobSheetQuery,
  markJobSheetPrintedAtom,
  mergeableJobsQuery,
  planSuggestionsQuery,
  productionKey,
  updateJobOperationAtom,
  updateWorksOrderAtom,
  worksOrderQuery,
} from "@/rpc/production";
import { jobRollsAtom } from "@/rpc/roll-stock";
import { tripsKey } from "@/rpc/trips";

const AssembleKitsDialog = openedLater(() =>
  import("@/components/kits/assemble-kits-dialog").then((m) => m.AssembleKitsDialog),
);
const NewDateDialog = openedLater(() =>
  import("@/components/orders/new-date-dialog").then((m) => m.NewDateDialog),
);
const HoldJobDialog = openedLater(() =>
  import("@/components/production/hold-job-dialog").then((m) => m.HoldJobDialog),
);

const RaiseOutworkDialog = openedLater(() =>
  import("@/components/outwork/raise-outwork-dialog").then((m) => m.RaiseOutworkDialog),
);
const BookProductionDialog = openedLater(() =>
  import("@/components/production/book-production-dialog").then((m) => m.BookProductionDialog),
);
const BookToStockDialog = openedLater(() =>
  import("@/components/production/book-to-stock-dialog").then((m) => m.BookToStockDialog),
);
const CompleteJobDialog = openedLater(() =>
  import("@/components/production/complete-job-dialog").then((m) => m.CompleteJobDialog),
);
const IssueMaterialDialog = openedLater(() =>
  import("@/components/production/issue-material-dialog").then((m) => m.IssueMaterialDialog),
);
const ReturnIssueDialog = openedLater(() =>
  import("@/components/production/job-lifecycle-dialogs").then((m) => m.ReturnIssueDialog),
);
const ReopenJobDialog = openedLater(() =>
  import("@/components/production/job-lifecycle-dialogs").then((m) => m.ReopenJobDialog),
);
const EditJobDialog = openedLater(() =>
  import("@/components/production/job-lifecycle-dialogs").then((m) => m.EditJobDialog),
);
const EditBookingDialog = openedLater(() =>
  import("@/components/production/job-lifecycle-dialogs").then((m) => m.EditBookingDialog),
);
const ReplanJobDialog = openedLater(() =>
  import("@/components/production/job-plan-dialogs").then((m) => m.ReplanJobDialog),
);
const CancelJobDialog = openedLater(() =>
  import("@/components/production/job-plan-dialogs").then((m) => m.CancelJobDialog),
);
const SplitJobDialog = openedLater(() =>
  import("@/components/production/job-split-dialogs").then((m) => m.SplitJobDialog),
);
const MergeJobsDialog = openedLater(() =>
  import("@/components/production/job-split-dialogs").then((m) => m.MergeJobsDialog),
);
const JobStepsDialog = openedLater(() =>
  import("@/components/production/job-steps-dialog").then((m) => m.JobStepsDialog),
);
const ReconcileJobDialog = openedLater(() =>
  import("@/components/production/reconcile-job").then((m) => m.ReconcileJobDialog),
);
const RemoveOperationDialog = openedLater(() =>
  import("@/components/production/route-editor").then((m) => m.RemoveOperationDialog),
);
const EditStepDialog = openedLater(() =>
  import("@/components/production/route-editor").then((m) => m.EditStepDialog),
);
const ChangeMachineDialog = openedLater(() =>
  import("@/components/production/route-editor").then((m) => m.ChangeMachineDialog),
);
const AddOperationDialog = openedLater(() =>
  import("@/components/production/route-editor").then((m) => m.AddOperationDialog),
);
const SplitPalletDialog = openedLater(() =>
  import("@/components/stock/split-pallet-dialog").then((m) => m.SplitPalletDialog),
);

export const Route = createFileRoute("/_staff/production/$woNo")({
  validateSearch: searchParams(recordTab),
  component: JobPage,
});

function JobPage() {
  const { woNo } = Route.useParams();
  const number = recordNo(woNo);
  const valid = Number.isInteger(number) && number > 0;
  return (
    <Page>
      <ClientOnly fallback={<JobSkeleton woNo={woNo} />}>
        {valid ? <JobLoader woNo={number} /> : <JobNotFound woNo={woNo} />}
      </ClientOnly>
    </Page>
  );
}

function JobLoader({ woNo }: { readonly woNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(worksOrderQuery(woNo));
  // What puts a notice above the steps, read with the job: arriving after it, a notice would push
  // the steps down from under the pointer, and an open menu or calendar off the screen.
  const sheet = useAtomValue(queryIf(canCall("getJobSheet"), () => jobSheetQuery(woNo)));
  const suggestions = useAtomValue(
    queryIf(canCall("acceptPlanSuggestions"), () => planSuggestionsQuery(woNo)),
  );
  const noticesDue = AsyncResult.isInitial(sheet) || AsyncResult.isInitial(suggestions);
  if (AsyncResult.isSuccess(result) && noticesDue) return <JobSkeleton woNo={String(woNo)} />;
  return AsyncResult.builder(result)
    .onInitial(() => <JobSkeleton woNo={String(woNo)} />)
    .onErrorTag("NotFound", () => <JobNotFound woNo={String(woNo)} />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load this job"
          description={
            Cause.hasDies(cause) ? "Something went wrong on the server." : "Reload to try again."
          }
        />
      </Panel>
    ))
    .onSuccess((job) => <JobDetail job={job} />)
    .render();
}

function JobNotFound({ woNo }: { readonly woNo: string }) {
  return (
    <Panel>
      <EmptyMessage
        icon={SearchXIcon}
        title={`Job ${woNo} not found`}
        description="It may have been mistyped, or it was never raised."
        action={
          <Button variant="outline" size="sm" asChild>
            <Link to="/production">
              <ArrowLeftIcon />
              All jobs
            </Link>
          </Button>
        }
      />
    </Panel>
  );
}

function JobDetail({ job }: { readonly job: WorksOrder }) {
  const [bookingOp, setBookingOp] = useState<number | null>(null);
  const [bookOpen, setBookOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [replanOpen, setReplanOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [newDateOpen, setNewDateOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<ProductionBooking | null>(null);
  const [returningIssue, setReturningIssue] = useState<MaterialIssue | null>(null);
  const [assembleOpen, setAssembleOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const kitResult = useAtomValue(kitProgressQuery(job.woNo));
  const kit = AsyncResult.isSuccess(kitResult) ? kitResult.value : null;
  // A kit job's stock comes from assembling its components, not from booking to stock.
  const isKitJob = kit !== null && kit.woNo === job.woNo;
  const openStock = () => (isKitJob ? setAssembleOpen(true) : setStockOpen(true));
  const [addOpen, setAddOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [moving, setMoving] = useState<JobOperation | null>(null);
  const [editingStep, setEditingStep] = useState<JobOperation | null>(null);
  const [removing, setRemoving] = useState<JobOperation | null>(null);
  /** The step as the job has it now, so a form open on it sees what someone else changes. */
  const liveStep = (step: JobOperation | null) =>
    step && (job.operations.find((o) => o.id === step.id) ?? step);
  const markPrinted = useAtomSet(markJobSheetPrintedAtom, { mode: "promiseExit" });
  const updateJob = useAtomSet(updateWorksOrderAtom, { mode: "promiseExit" });
  const setCadReady = useSetCadReady();
  const [printing, setPrinting] = useState(false);
  const { can, canCall, user } = useAccess();
  const outworkResult = useAtomValue(outworkQuery({ woNo: job.woNo }));
  const outwork = AsyncResult.isSuccess(outworkResult) ? outworkResult.value : [];
  const bought = outwork.find((i) => i.kind === "whole_item");
  const [sendingOutside, setSendingOutside] = useState<JobOperation | null>(null);
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const updateOperation = useAtomSet(updateJobOperationAtom, { mode: "promiseExit" });
  const completeOperation = useAtomSet(completeOperationAtom, { mode: "promiseExit" });
  const outstanding = isOutstanding(job.status);
  // A roll planned for the job (card 99) is issued as the run is booked: board is not missing.
  const rollResult = useAtomValue(queryIf(canCall("jobRolls"), () => jobRollsAtom(job.woNo)));
  const rollPlanned =
    AsyncResult.isSuccess(rollResult) && (rollResult.value?.plans.length ?? 0) > 0;
  const boardMissing = outstanding && job.needsBoard && job.boardIssuedQty <= 0 && !rollPlanned;
  // A kit job's steps are booked by assembling it; wait until we know the job is not one.
  const canBook =
    canCall("bookProduction") &&
    outstanding &&
    !AsyncResult.isInitial(kitResult) &&
    !isKitJob &&
    bought === undefined &&
    job.operations.some(isBookable);
  const canIssue = canCall("issueMaterial") && outstanding;
  const canBookToStock =
    !AsyncResult.isInitial(kitResult) &&
    (isKitJob
      ? canCall("assembleKits") && outstanding
      : canCall("bookToStock") &&
        job.sample === null &&
        job.status !== "cancelled" &&
        !(job.needsBoard && job.boardIssuedQty <= 0));
  const canAddStep = canCall("addJobOperation") && isRouteEditable(job);
  // Bought cut to size: it has no steps on purpose.
  const cut = job.operations.length === 0 && arrivesCut(job);
  const canSetSteps =
    canCall("setJobSteps") && job.operations.length === 0 && bought === undefined && !cut;
  // Reconcile job: planned against actual, the office's last step before Complete job.
  const canReconcile =
    canCall("closeOutJob") &&
    job.status !== "cancelled" &&
    !AsyncResult.isInitial(kitResult) &&
    !isKitJob;
  const canMarkPrinted =
    canCall("markJobSheetPrinted") && outstanding && job.jobSheetPrintedAt === null;
  const canComplete = canCall("completeWorksOrder") && (outstanding || needsCloseOut(job));
  const canReopen = canCall("reopenWorksOrder") && job.status === "complete";
  const canEditJob = canCall("updateWorksOrder") && outstanding;
  const canReplanJob = canCall("replanWorksOrder") && canReplan(job) && bought === undefined;
  const canCancelJob = canCall("cancelWorksOrder") && canCancel(job);
  const canHold = canCall("holdWorksOrder") && outstanding;
  const canMarkCad = canCall("setJobCadReady") && outstanding;
  // The date the customer was given, moved for the order line and the job together.
  const dated =
    canCall("rescheduleDeliveries") && outstanding && job.movableLineId
      ? {
          lineId: job.movableLineId,
          dueOn: job.dueOn,
          name: `Job ${job.woNo} for ${job.customerName ?? "stock"}`,
        }
      : null;
  // Only a job nobody has started, and not one tied to a kit or a sample.
  const canSplitJob =
    canCall("splitWorksOrder") &&
    canChangeShape(job) &&
    job.quantity > 1 &&
    !AsyncResult.isInitial(kitResult) &&
    !isKitJob;
  const mergeableResult = useAtomValue(
    queryIf(canCall("mergeWorksOrders") && canChangeShape(job), () => mergeableJobsQuery(job.woNo)),
  );
  const mergeable = AsyncResult.isSuccess(mergeableResult) ? (mergeableResult.value ?? []) : [];
  // A job still needing board can go to whoever decides where it comes from.
  const canSendForDecision =
    canSendForBoardDecision(user.permissions) &&
    outstanding &&
    job.needsBoard &&
    job.boardIssuedQty <= 0 &&
    bought === undefined;
  // A kit job's steps are done by assembling it.
  const canTickSteps =
    canCall("completeOperation") && outstanding && !AsyncResult.isInitial(kitResult) && !isKitJob;
  const lastSeq = Math.max(...job.operations.map((o) => o.seq));
  const canOpenItem = job.specNo !== null && canCall("getSpec");

  // The header shows what this job is likely to need now, the next step as the main button; the
  // rest is under More.
  const needsBoard = job.needsBoard && job.boardIssuedQty < (job.boardRequiredQty ?? 1);
  const stockWaiting = isKitJob ? kit.readyQty > 0 : job.madeQty > job.bookedToStockQty;
  const toClose = shippedInFull(job) || needsCloseOut(job);
  const stockLabel = isKitJob ? "Assemble kits" : "Book to stock";
  const completeLabel = outstanding ? "Complete job" : "Close out";
  const ready = useReadyToShip(job.sample === null ? job.orderNo : null, job.woNo);
  const next = nextJobStep(
    {
      outstanding,
      sheetPrinted: job.jobSheetPrintedAt !== null,
      started: job.bookings.length > 0 || job.receipts.length > 0,
      boardMissing,
      stepsLeft: job.operations.some((op) => op.completedAt === null),
      stockWaiting,
      readyToShip: ready !== null && !ready.onStop,
      toClose,
    },
    {
      print: canCall("markJobSheetPrinted"),
      issue: canIssue,
      book: canBook,
      stock: canBookToStock,
      ship: canCall("createDespatch"),
      complete: canComplete,
    },
  );
  const hasMore =
    (canIssue && !needsBoard) ||
    (canBookToStock && !stockWaiting) ||
    (canComplete && !toClose) ||
    canMarkPrinted ||
    canEditJob ||
    canReplanJob ||
    canHold ||
    canMarkCad ||
    canSplitJob ||
    mergeable.length > 0 ||
    canReconcile ||
    canCancelJob;

  // Steps still to run here with no speed count no run hours in the plan.
  const noSpeed = outstanding
    ? noSpeedWork(
        job.operations
          .filter((op) => op.completedAt === null && op.outsideProcessCode === null)
          .map((op) => ({ ...op, remainingQty: op.plannedQty - op.bookedQty - op.scrappedQty })),
      )
    : [];

  const openItem = (
    <Link
      to="/specs/$specNo"
      params={{ specNo: job.specNo ?? "" }}
      search={job.versionNo === null ? {} : { v: job.versionNo }}
    >
      <FileTextIcon />
      Open item
    </Link>
  );

  // Leftover costs are zero for staff without costs.view; they see no amount.
  const showCosts = can("costs.view");
  const wasteCost = job.leftovers
    .filter((l) => l.disposition === "waste")
    .reduce((sum, l) => sum + l.quantity * l.unitCost, 0);

  const openBook = (op: JobOperation | null) => {
    setBookingOp(op?.id ?? null);
    setBookOpen(true);
  };

  const onBringInHouse = async (op: JobOperation) => {
    const exit = await updateOperation({
      payload: { operationId: op.id, outsideProcessCode: null },
      reactivityKeys: [productionKey],
    });
    if (Exit.isSuccess(exit)) toast.success(`Step ${op.seq} is back on ${op.machineCode}`);
    else toast.error("Couldn't change the step", { description: describeFailure(exit) });
  };

  /** Ticks a step done, or back. The last step completes the job, so it goes through Complete. */
  const onToggleStep = async (op: JobOperation) => {
    const complete = op.completedAt === null;
    if (complete && op.seq === lastSeq) {
      setCompleteOpen(true);
      return;
    }
    const exit = await completeOperation({
      payload: { operationId: op.id, complete },
      reactivityKeys: [productionKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(complete ? `Step ${op.seq} complete` : `Step ${op.seq} reopened`);
    } else {
      toast.error("Couldn't change the step", { description: describeFailure(exit) });
    }
  };

  const onMarkPrinted = async () => {
    setPrinting(true);
    const exit = await markPrinted({
      payload: { woNo: job.woNo },
      reactivityKeys: [productionKey],
    });
    setPrinting(false);
    if (Exit.isSuccess(exit)) toast.success(`Job sheet for job ${job.woNo} marked printed`);
    else toast.error("Couldn't mark the job sheet printed", { description: describeFailure(exit) });
  };
  const setRush = async (rush: boolean) => {
    const exit = await updateJob({
      payload: { woNo: job.woNo, rush },
      reactivityKeys: [productionKey, salesOrdersKey, tripsKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${job.woNo} is ${rush ? "rush" : "not rush any more"}`);
    } else {
      toast.error("Couldn't change that", { description: describeFailure(exit) });
    }
  };

  const header = (
    <>
      <PageHeader
        eyebrow={
          <Link
            to="/production"
            className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            Production
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Job <span className="font-mono">{job.woNo}</span>
            </span>
            <WorksOrderStatusBadge status={job.status} />
            <RushBadge rush={job.rush} />
            <RedoBadge redo={job.redoFor} />
            {job.hold && <StatusBadge tone="critical">On hold</StatusBadge>}
            {job.cadReady && <StatusBadge tone="success">CAD ready</StatusBadge>}
            <SampleBadge sample={job.sample} />
            <JobBoardBadge woNo={job.woNo} outstanding={outstanding} />
            <ItemFlags ids={job.flagIds} labelled />
          </span>
        }
        description={
          <>
            {job.customerCode !== null && canCall("getCustomer") ? (
              <CustomerLink code={job.customerCode}>
                <span className="font-sans">{job.customerName ?? job.customerCode}</span>
              </CustomerLink>
            ) : (
              (job.customerName ?? "Stock job")
            )}{" "}
            ·{" "}
            {job.specNo !== null && canCall("getSpec") ? (
              <SpecLink specNo={job.specNo} versionNo={job.versionNo}>
                {job.partNo}
              </SpecLink>
            ) : (
              <span className="font-mono">{job.partNo}</span>
            )}
            {job.description ? ` · ${job.description}` : ""}
          </>
        }
        actions={
          <>
            {job.status !== "cancelled" && (
              <Button variant={next === "print" ? "default" : "outline"} asChild>
                <Link to="/production/$woNo/print" params={{ woNo: String(job.woNo) }}>
                  <PrinterIcon />
                  {job.jobSheetPrintedAt === null ? "Print job sheet" : "Reprint job sheet"}
                </Link>
              </Button>
            )}
            {canIssue && needsBoard && (
              <Button
                variant={next === "issue" ? "default" : "outline"}
                onClick={() => setIssueOpen(true)}
              >
                <PackageOpenIcon />
                Issue material
              </Button>
            )}
            {canBook && (
              <Button
                variant={next === "book" ? "default" : "outline"}
                onClick={() => openBook(null)}
              >
                <ClipboardListIcon />
                Book production
              </Button>
            )}
            {canBookToStock && stockWaiting && (
              <Button variant={next === "stock" ? "default" : "outline"} onClick={openStock}>
                <PackageCheckIcon />
                {stockLabel}
              </Button>
            )}
            {canComplete && toClose && (
              <Button
                variant={next === "complete" ? "default" : "outline"}
                onClick={() => setCompleteOpen(true)}
              >
                <CircleCheckIcon />
                {completeLabel}
              </Button>
            )}
            {canReopen && (
              <Button variant="outline" onClick={() => setReopenOpen(true)}>
                <RotateCcwIcon />
                Reopen job
              </Button>
            )}
            {/* Staff who can only look get the button, not a menu of one. */}
            {canOpenItem && !hasMore && (
              <Button variant="outline" asChild>
                {openItem}
              </Button>
            )}
            {hasMore && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" aria-label="More actions">
                    <MoreHorizontalIcon />
                    More
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {canIssue && !needsBoard && (
                    <DropdownMenuItem onSelect={() => setIssueOpen(true)}>
                      <PackageOpenIcon />
                      Issue material
                    </DropdownMenuItem>
                  )}
                  {canBookToStock && !stockWaiting && (
                    <DropdownMenuItem onSelect={openStock}>
                      <PackageCheckIcon />
                      {stockLabel}
                    </DropdownMenuItem>
                  )}
                  {canComplete && !toClose && (
                    <DropdownMenuItem onSelect={() => setCompleteOpen(true)}>
                      <CircleCheckIcon />
                      {completeLabel}
                    </DropdownMenuItem>
                  )}
                  {canOpenItem && <DropdownMenuItem asChild>{openItem}</DropdownMenuItem>}
                  {canMarkPrinted && (
                    <DropdownMenuItem disabled={printing} onSelect={() => void onMarkPrinted()}>
                      <FileCheckIcon />
                      Mark sheet printed
                    </DropdownMenuItem>
                  )}
                  {canEditJob && (
                    <DropdownMenuItem onSelect={() => setEditOpen(true)}>
                      <PencilIcon />
                      Edit job
                    </DropdownMenuItem>
                  )}
                  {canEditJob && (
                    <DropdownMenuItem onSelect={() => void setRush(!job.rush)}>
                      <ZapIcon />
                      {job.rush ? "Not rush any more" : "Mark as rush"}
                    </DropdownMenuItem>
                  )}
                  {dated && (
                    <DropdownMenuItem onSelect={() => setNewDateOpen(true)}>
                      <CalendarArrowUpIcon />
                      New due date
                    </DropdownMenuItem>
                  )}
                  {canReplanJob && (
                    <DropdownMenuItem onSelect={() => setReplanOpen(true)}>
                      <CalendarClockIcon />
                      Re-plan dates
                    </DropdownMenuItem>
                  )}
                  {canHold && (
                    <DropdownMenuItem onSelect={() => setHoldOpen(true)}>
                      <CirclePauseIcon />
                      {job.hold ? "Change hold reason" : "Put job on hold"}
                    </DropdownMenuItem>
                  )}
                  {canMarkCad && (
                    <DropdownMenuItem onSelect={() => void setCadReady(job.woNo, !job.cadReady)}>
                      <DraftingCompassIcon />
                      {job.cadReady ? "CAD not ready any more" : "Mark CAD ready"}
                    </DropdownMenuItem>
                  )}
                  {canSplitJob && (
                    <DropdownMenuItem onSelect={() => setSplitOpen(true)}>
                      <SplitIcon />
                      Split job
                    </DropdownMenuItem>
                  )}
                  {mergeable.length > 0 && (
                    <DropdownMenuItem onSelect={() => setMergeOpen(true)}>
                      <MergeIcon />
                      Merge jobs
                    </DropdownMenuItem>
                  )}
                  {canReconcile && (
                    <DropdownMenuItem onSelect={() => setReconcileOpen(true)}>
                      <ScaleIcon />
                      Reconcile job
                    </DropdownMenuItem>
                  )}
                  {canCancelJob && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setCancelOpen(true)}>
                        <XCircleIcon />
                        Cancel job
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <RunningTimers woNo={job.woNo} />
      <JobHoldNotice job={job} />
      {job.customerOnStop && (
        <div
          role="status"
          aria-label="Customer on stop"
          className="bg-critical-soft text-critical-ink rounded-xl px-4 py-3 text-sm"
        >
          <span className="font-medium">{job.customerName ?? "The customer"} is on stop.</span> What
          this job makes can't ship until accounts take them off it: ask before making more.
        </div>
      )}
      {job.dateMove && (
        <div
          role="status"
          aria-label="Due date moved"
          className="bg-warning-soft text-warning-ink rounded-xl px-4 py-3 text-sm"
        >
          <DateMoveNote move={job.dateMove} className="text-sm" />
        </div>
      )}
      {job.lateFinish && (
        <div
          role="status"
          data-testid="planned-after-due"
          className="bg-critical-soft text-critical-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <TriangleAlertIcon className="size-4 shrink-0" />
          <span className="flex-1">
            Due {formatDate(job.dueOn)}, but planned to finish on {lateFinishText(job.lateFinish)}.
          </span>
        </div>
      )}
      <RedoNotice redo={job.redoFor} />
      <JobSplitNotice job={job} />
      <OrderQuantityNotice job={job} onEdit={canEditJob ? () => setEditOpen(true) : undefined} />

      {job.jobSheetVoidNote !== "" && job.jobSheetPrintedAt === null && outstanding && (
        <div
          role="alert"
          data-testid="job-sheet-void"
          className="bg-critical-soft text-critical-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <FileWarningIcon className="size-4 shrink-0" />
          <span className="flex-1">
            <span className="font-medium">Reprint needed — earlier copy void.</span>{" "}
            {job.jobSheetVoidNote}. Print the new sheet and take the old one off the floor.
          </span>
          <Button size="sm" asChild>
            <Link to="/production/$woNo/print" params={{ woNo: String(job.woNo) }}>
              <PrinterIcon />
              Print job sheet
            </Link>
          </Button>
        </div>
      )}
      {job.salesOrderLineId !== null && outstanding && (
        <OutdatedVersionNotices filter={{ woNo: job.woNo }} />
      )}
      <ToolingRepairNotices filter={{ woNo: job.woNo }} />
      <JobFloorProblems woNo={job.woNo} />

      {job.sample && (
        <div
          role="status"
          className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <FlaskConicalIcon className="size-4 shrink-0" />
          <span className="flex-1">
            This job makes {sampleText(job.sample)?.toLowerCase()} of the item for the customer. Its
            boxes don't go into stock: complete the job when they are made.
            {job.sampleNotes.trim() && (
              <span className="mt-1 block font-medium whitespace-pre-wrap">{job.sampleNotes}</span>
            )}
          </span>
          {canCall("listSpecSamples") && (
            <Button size="sm" variant="outline" asChild>
              <Link
                to="/samples"
                search={job.customerCode !== null ? { customer: job.customerCode } : {}}
              >
                See the request
              </Link>
            </Button>
          )}
        </div>
      )}
      {outstanding && bought && (
        <div
          role="status"
          className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <TruckIcon className="size-4 shrink-0" />
          <span className="flex-1">
            {bought.supplierName} makes the whole item on PO {bought.poNo}. There is nothing to plan
            or book: the job is complete when the goods are received.
          </span>
        </div>
      )}
      <SetAsideBoardNotice rows={job.setAsideBoard} />
      {boardMissing && bought === undefined && (
        <div
          role="status"
          className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <TriangleAlertIcon className="size-4 shrink-0" />
          <span className="flex-1">
            Board has not been issued to this job, so production
            {job.sample === null && " and stock"} can't be booked yet.
            {!canIssue && ` ${whoIssuesBoard()} issues it.`}
          </span>
          {!canIssue && <AskForBoard woNo={job.woNo} />}
          {canIssue && (
            <Button size="sm" variant="outline" onClick={() => setIssueOpen(true)}>
              Issue material
            </Button>
          )}
          {canSendForDecision && <SendForBoardDecisionButton woNo={job.woNo} />}
        </div>
      )}
      <ToBookToStock job={job} onBook={canBookToStock && !isKitJob ? openStock : undefined} />
      {ready !== null && <ReadyToShipStep ready={ready} main={next === "ship"} />}
      {shippedInFull(job) && (
        <div
          role="status"
          className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <TruckIcon className="size-4 shrink-0" />
          <span className="flex-1">
            {job.orderNo !== null && (
              <OrderRef customerPo={job.customerPo} orderNo={job.orderNo} lineNo={job.lineNo} />
            )}{" "}
            {job.orderClosedShort ? "was closed short" : "has shipped in full"}, but the job is
            still open.{" "}
            {canCancel(job)
              ? "Nobody has started it: cancel it, unless the goods are still wanted for stock. That takes it off Production and the tablets, and frees its board."
              : "Complete it so it leaves Production and the tablets."}
          </span>
          {canCancelJob && (
            <Button size="sm" variant="outline" onClick={() => setCancelOpen(true)}>
              Cancel job
            </Button>
          )}
          {canComplete && (
            <Button size="sm" variant="outline" onClick={() => setCompleteOpen(true)}>
              Complete job
            </Button>
          )}
        </div>
      )}
      {job.status === "complete" && job.completionReason && (
        <div
          role="status"
          className="bg-muted text-muted-foreground flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <CircleCheckIcon className="size-4 shrink-0" />
          <span className="flex-1">
            Completed with its board not issued or nothing booked: “{job.completionReason}”
          </span>
        </div>
      )}
      {needsCloseOut(job) && (
        <div
          role="status"
          className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <PackageIcon className="size-4 shrink-0" />
          <span className="flex-1">
            The order has everything it needs, with {formatInteger(job.leftoverQty)} still on the
            job's pallets. Close the job out to send them to waste or stock.
          </span>
          {canComplete && (
            <Button size="sm" variant="outline" onClick={() => setCompleteOpen(true)}>
              Close out
            </Button>
          )}
        </div>
      )}
    </>
  );

  const details = (
    <>
      <JobFacts job={job} />
      {outstanding && <JobSheetGaps woNo={job.woNo} />}

      {outstanding && canCall("getJobSheet") && (
        <JobGapsNote woNo={job.woNo} hasSteps={job.operations.length > 0} />
      )}
      {job.specNo !== null && job.versionNo !== null && (
        <MissingSteps
          specNo={job.specNo}
          versionNo={job.versionNo}
          notes={job.jobNotes}
          woNo={job.woNo}
        />
      )}

      {canCall("listBoardDecisions") && (
        <JobBoardDecisions woNo={job.woNo} canSend={canSendForDecision} />
      )}
      {kit !== null && (
        <KitProgressPanel
          kit={kit}
          currentWoNo={job.woNo}
          onAssemble={() => setAssembleOpen(true)}
        />
      )}

      <Panel
        title="Job status"
        description={`Material in, ${job.operations.length} ${job.operations.length === 1 ? "operation" : "operations"}${job.sample === null ? ", stock out" : ""}`}
        action={
          canAddStep && (
            <span className="flex flex-wrap gap-2">
              {canSetSteps && (
                <Button size="sm" onClick={() => setStepsOpen(true)}>
                  <ListOrderedIcon />
                  Set the steps
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
                <PlusIcon />
                Add step
              </Button>
            </span>
          )
        }
      >
        <NoSpeedNotice work={noSpeed} className="mb-3" />
        {cut && <p className="text-muted-foreground mb-3 text-sm">{ARRIVES_CUT_TEXT}</p>}
        <JobStatusTable
          job={job}
          onBook={openBook}
          onIssue={() => setIssueOpen(true)}
          onBookToStock={openStock}
          canBook={canBook}
          canBookToStock={canBookToStock}
          stockLabel={stockLabel}
          onChangeMachine={setMoving}
          onEditStep={setEditingStep}
          onRemove={setRemoving}
          onSendOutside={setSendingOutside}
          onBringInHouse={onBringInHouse}
          onToggleComplete={canTickSteps ? onToggleStep : undefined}
          outwork={outwork}
        />
        {job.sample === null && !isKitJob && <StepsToItem job={job} />}
      </Panel>

      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Panel title="Special requirements">
          {job.specialRequirements.trim() ? (
            <div className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm whitespace-pre-wrap">
              {job.specialRequirements}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">None.</p>
          )}
        </Panel>
        <JobBoardPanel woNo={job.woNo} />
        {!job.needsBoard && <JobCustomerSheetsPanel job={job} />}
        <JobRollPanel woNo={job.woNo} status={job.status} />
        <JobInksPanel woNo={job.woNo} status={job.status} />
        {job.needsBoard && <JobTrimPanel job={job} />}
        {job.costs !== null && (
          <CostsPanel costs={job.costs} quantity={job.quantity} toStock={job.sample === null} />
        )}
        {job.margin && (
          <MarginPanel
            margin={job.margin}
            finished={job.margin.finished ?? job.status === "complete"}
            split={(job.splitJobs?.length ?? 0) > 0}
            material={job.costs?.material}
          />
        )}
      </div>

      <OutworkPanel
        filter={{ woNo: job.woNo }}
        description="Work suppliers do for this job. Receiving it on the purchase order books the step."
      />

      <Panel title="Bookings" description="Good, scrap and time booked against each operation">
        <BookingsTable
          rows={job.bookings}
          empty="Nothing booked yet"
          onEdit={
            canCall("correctBooking") && job.status !== "cancelled" ? setEditingBooking : undefined
          }
        />
      </Panel>

      <Panel title="Material issued" description="Board and materials taken from stock for the job">
        <MaterialIssuesTable
          rows={job.materialIssues}
          empty="No material issued"
          onReturn={canCall("reverseMaterialIssue") ? setReturningIssue : undefined}
        />
      </Panel>

      {job.sample === null && (
        <Panel title="Stock received" description="Finished goods booked off the job into stock">
          <ReceiptsTable rows={job.receipts} woNo={job.woNo} empty="Nothing in stock yet" />
        </Panel>
      )}

      <Panel
        title="Pallets"
        description="Finished stock this job put on pallets"
        action={
          job.pallets.some((p) => p.quantity > 0) ? (
            <Button variant="outline" size="sm" asChild>
              <Link to="/production/$woNo/labels" params={{ woNo: String(job.woNo) }}>
                <TagIcon />
                Print labels
              </Link>
            </Button>
          ) : (
            outstanding && (
              <Button variant="outline" size="sm" asChild>
                <Link
                  to="/production/$woNo/labels"
                  params={{ woNo: String(job.woNo) }}
                  search={{ ahead: true }}
                >
                  <TagIcon />
                  Print labels ahead
                </Link>
              </Button>
            )
          )
        }
      >
        <PalletsTable
          rows={job.pallets}
          leftovers={job.leftovers}
          empty="No pallets yet"
          onSplit={
            canCall("splitPallet")
              ? (p) =>
                  setSplitting({
                    id: p.palletId,
                    partNo: job.partNo,
                    quantity: p.quantity,
                    jobNo: job.woNo,
                  })
              : undefined
          }
        />
        <SplitPalletDialog pallet={splitting} onOpenChange={(o) => !o && setSplitting(null)} />
      </Panel>

      <ReconciliationsPanel woNo={job.woNo} />

      {job.leftovers.length > 0 && (
        <Panel
          title="Leftover stock"
          description={
            showCosts && job.leftovers.some((l) => l.disposition === "waste")
              ? `Cleared when the job closed. ${formatMoney(wasteCost)} written off to waste, charged to the order.`
              : "Cleared when the job closed."
          }
        >
          <LeftoversTable rows={job.leftovers} showCosts={showCosts} />
        </Panel>
      )}
    </>
  );

  return (
    <>
      {header}
      <RecordTabs
        kind="job"
        recordKey={job.woNo}
        tabs={[{ value: "details", label: "Details", content: details }]}
        notes={{
          count: job.jobNotes.trim() ? 1 : 0,
          content: (
            <Panel title="Job notes">
              {job.jobNotes.trim() ? (
                <p className="text-sm whitespace-pre-wrap">{job.jobNotes}</p>
              ) : (
                <p className="text-muted-foreground text-sm">No notes on this job.</p>
              )}
            </Panel>
          ),
        }}
      />

      <BookProductionDialog
        job={job}
        operationId={bookingOp}
        open={bookOpen}
        onOpenChange={setBookOpen}
        onLastStepFinished={canBookToStock && !isKitJob ? () => setStockOpen(true) : undefined}
      />
      <BookToStockDialog job={job} open={stockOpen} onOpenChange={setStockOpen} />
      <IssueMaterialDialog job={job} open={issueOpen} onOpenChange={setIssueOpen} />
      <CompleteJobDialog job={job} open={completeOpen} onOpenChange={setCompleteOpen} />
      <ReconcileJobDialog job={job} open={reconcileOpen} onOpenChange={setReconcileOpen} />
      <ReopenJobDialog job={job} open={reopenOpen} onOpenChange={setReopenOpen} />
      <EditJobDialog job={job} open={editOpen} onOpenChange={setEditOpen} />
      <ReplanJobDialog job={job} open={replanOpen} onOpenChange={setReplanOpen} />
      <CancelJobDialog job={job} open={cancelOpen} onOpenChange={setCancelOpen} />
      <NewDateDialog line={newDateOpen ? dated : null} onClose={() => setNewDateOpen(false)} />
      <SplitJobDialog job={job} open={splitOpen} onOpenChange={setSplitOpen} />
      <MergeJobsDialog
        job={job}
        candidates={mergeable}
        open={mergeOpen}
        onOpenChange={setMergeOpen}
      />
      <HoldJobDialog job={holdOpen ? job : null} onClose={() => setHoldOpen(false)} />

      <EditBookingDialog
        job={job}
        booking={editingBooking}
        onOpenChange={(open) => !open && setEditingBooking(null)}
      />
      <ReturnIssueDialog
        job={job}
        issue={returningIssue}
        onOpenChange={(open) => !open && setReturningIssue(null)}
      />
      {isKitJob && kit !== null && (
        <AssembleKitsDialog kit={kit} open={assembleOpen} onOpenChange={setAssembleOpen} />
      )}
      <AddOperationDialog job={job} open={addOpen} onOpenChange={setAddOpen} />
      <JobStepsDialog job={stepsOpen ? job : null} onClose={() => setStepsOpen(false)} />
      <ChangeMachineDialog
        job={job}
        operation={liveStep(moving)}
        onOpenChange={(open) => !open && setMoving(null)}
      />
      <EditStepDialog
        job={job}
        operation={liveStep(editingStep)}
        onOpenChange={(open) => !open && setEditingStep(null)}
      />
      <RaiseOutworkDialog
        target={
          sendingOutside && {
            kind: "step",
            operationId: sendingOutside.id,
            woNo: job.woNo,
            seq: sendingOutside.seq,
            processCode: sendingOutside.outsideProcessCode,
            quantity: sendingOutside.remainingQty,
            itemText: `${job.partNo} ${job.description}`.trim(),
          }
        }
        onClose={() => setSendingOutside(null)}
      />
      <RemoveOperationDialog
        job={job}
        operation={liveStep(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
      />
    </>
  );
}

/** What the job has cost so far, for staff who can see costs. */
function CostsPanel({
  costs,
  quantity,
  toStock,
}: {
  readonly costs: JobCosts;
  readonly quantity: number;
  readonly toStock: boolean;
}) {
  const total = costs.material + costs.labour + costs.outwork + costs.landed;
  return (
    <Panel
      title="Cost so far"
      description="Material issued, labour booked, outwork and sundries received, and supplier charges on what was bought for it"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm" data-testid="job-costs">
        {(
          [
            ["Material", costs.material],
            ["Labour", costs.labour],
            ["Outwork and sundries", costs.outwork],
            ["Freight, duty and charges", costs.landed],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular">{formatMoney(value)}</dd>
          </div>
        ))}
        <dt className="border-t pt-2 font-medium">Total</dt>
        <dd className="border-t pt-2 text-right font-medium tabular">
          {formatMoney(total)}
          {total > 0 && quantity > 0 && (
            <span className="text-muted-foreground block text-xs font-normal">
              {formatMoney(total / quantity)} each on {formatInteger(quantity)}
            </span>
          )}
        </dd>
      </dl>
      {costs.board !== null && <BoardCostingFacts board={costs.board} toStock={toStock} />}
    </Panel>
  );
}

/**
 * What the job sells for against what it was quoted to cost and what it has cost, for staff who
 * see both prices and costs (docs/departures.md, "Job margin and gross profit by job").
 */
function MarginPanel({
  margin,
  finished,
  split,
  material,
}: {
  readonly margin: JobMargin;
  /** The job is complete, so its actual cost should be all in. */
  readonly finished: boolean;
  /** Other jobs make part of the order line: their costs are in the actual cost. */
  readonly split: boolean;
  /** Material booked to this job alone. */
  readonly material: number | undefined;
}) {
  const { sales, soldQty, shipped } = margin;
  // While it runs, costs are still to come.
  const gap = finished ? jobCostGap({ ...margin, material: split ? undefined : material }) : null;
  const costs = [
    ["Quoted", margin.quotedCost, "No cost on the item"],
    [finished ? "Actual" : "Actual so far", margin.actualCost, "Nothing booked or issued"],
  ] as const;
  return (
    <Panel
      title="Margin"
      description={`${formatInteger(soldQty)} ${shipped ? "shipped" : "ordered"}, before tax, charges and freight${split ? ". Costs of the jobs split from this one are included" : ""}`}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm" data-testid="job-margin">
        <dt className="text-muted-foreground">Selling value</dt>
        <dd className="text-right font-medium tabular">{formatMoney(sales)}</dd>
        {costs.map(([label, cost, missing]) => {
          const pct = marginPctOf(sales, cost);
          const profit = cost === null ? null : sales - cost;
          return (
            <Fragment key={label}>
              <dt className="text-muted-foreground border-t pt-2">{label} cost</dt>
              <dd className="border-t pt-2 text-right tabular">
                {cost === null ? (
                  <span className="text-muted-foreground">{missing}</span>
                ) : (
                  formatMoney(cost)
                )}
              </dd>
              {profit !== null && (
                <>
                  <dt className="text-muted-foreground">{label} margin</dt>
                  <dd
                    className={cn(
                      "text-right font-medium tabular",
                      profit < 0 && "text-critical-ink",
                    )}
                  >
                    {formatMoney(profit)}
                    {pct !== null && ` · ${pct.toFixed(1)}%`}
                  </dd>
                </>
              )}
            </Fragment>
          );
        })}
      </dl>
      {gap && (
        <p className="text-warning-ink mt-3 border-t pt-3 text-sm" role="note">
          {gap}: the actual margin may read too high.
        </p>
      )}
    </Panel>
  );
}

/** A cost a unit or a sheet, to up to four places: "$3.572", "-$0.10". */
const unitCost = (value: number) => (value < 0 ? `-$${price(-value)}` : `$${price(value)}`);

const PLANNED_FROM: Record<NonNullable<JobBoardCosting["plannedFrom"]>, string> = {
  register: "the sheet's register cost",
  issued: "the item's own board as issued",
  held: "the item's own board held for the job",
  stock: "the stock sheets chosen for the job",
};

/**
 * The board the job is costed with, planned against issued, and what that makes its finished
 * stock cost (docs/departures.md, "Board issued costs the job").
 */
function BoardCostingFacts({
  board,
  toStock,
}: {
  readonly board: JobBoardCosting;
  /** False for a sample's job: nothing it makes is valued. */
  readonly toStock: boolean;
}) {
  const issuedEach = board.issuedSheets > 0 ? board.issuedCost / board.issuedSheets : null;
  const unknown = board.plannedSheetCost === null && board.issuedSheets > 0;
  return (
    <div className="mt-4 border-t pt-4" data-testid="job-board-costing">
      <h3 className="mb-2 text-sm font-medium">Board: planned and issued</h3>
      {board.uncostedSheets > 0 && (
        <p
          className="bg-warning-soft text-warning-ink mb-3 rounded-lg px-3 py-2 text-sm"
          data-testid="board-no-cost"
        >
          <span className="font-medium">
            {formatInteger(board.uncostedSheets)} of the sheets issued came from stock with no cost.
          </span>{" "}
          They count as $0.00, so the job's cost
          {toStock ? " and what its finished stock goes in at are" : " is"} too low.{" "}
          <Link to="/stock/valuation" search={{ noCost: true }} className="underline">
            Stock with no cost
          </Link>
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Planned</dt>
        <dd className="text-right tabular" data-testid="board-planned">
          {formatInteger(board.plannedSheets)} sheets
          {board.plannedSheetCost === null
            ? ", cost not known"
            : ` at ${unitCost(board.plannedSheetCost)} = ${formatMoney(
                board.plannedSheets * board.plannedSheetCost,
              )}`}
          {board.plannedFrom !== null && (
            <span className="text-muted-foreground block text-xs">
              from {PLANNED_FROM[board.plannedFrom]}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">Issued</dt>
        <dd className="text-right tabular" data-testid="board-issued">
          {formatInteger(board.issuedSheets)} sheets
          {issuedEach !== null && ` at ${unitCost(issuedEach)} = ${formatMoney(board.issuedCost)}`}
        </dd>
        {toStock && (
          <>
            <dt className="border-t pt-2 font-medium">Stock goes in at</dt>
            <dd
              className="border-t pt-2 text-right font-medium tabular"
              data-testid="board-stock-cost"
            >
              {unitCost(board.stockUnitCost)} each
              <span className="text-muted-foreground block text-xs font-normal">
                {board.adjustmentEach === 0
                  ? unknown
                    ? "the cost price: what the item's own board costs is not known"
                    : "the cost price"
                  : `cost price ${unitCost(board.baseUnitCost)}, board ${
                      board.adjustmentEach > 0 ? "+" : ""
                    }${unitCost(board.adjustmentEach)} each`}
              </span>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

/**
 * The job's header facts, laid out as the old system's Job Status screen: the item on the left,
 * the customer and board on the right, then the job's quantity, due date, order and job sheet.
 * Sizes are in inches. The item's style, size, board and closure come from the job sheet, for
 * staff who may read it.
 */
function JobFacts({ job }: { readonly job: WorksOrder }) {
  const { canCall } = useAccess();
  const mayReadSheet = canCall("getJobSheet");
  // A sample's job shows what it has made: none of it goes into stock.
  const stocked = job.sample === null ? job.bookedToStockQty : job.madeQty;
  const toStock = job.quantity > 0 ? stocked / job.quantity : 0;
  return (
    <section
      className="bg-card shadow-card rounded-xl text-sm"
      aria-label="Job facts"
      data-testid="job-facts"
    >
      <div className="grid gap-x-10 gap-y-1.5 px-5 py-4 md:grid-cols-2">
        {mayReadSheet ? (
          <SheetFacts job={job} />
        ) : (
          <FactList>
            <FactRow label="Item">
              <ItemRef job={job} />
            </FactRow>
            <FactRow label="Account">{job.customerCode ?? "—"}</FactRow>
            <FactRow label="Customer ref">{job.customerRef || "—"}</FactRow>
            <FactRow label="Customer">{job.customerName ?? "—"}</FactRow>
          </FactList>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-t px-5 py-3 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Quantity">
          <span className="text-base font-semibold tabular">{formatInteger(job.quantity)}</span>
        </Fact>
        <Fact label={job.sample === null ? "Booked to stock" : "Made"}>
          <div className="flex items-baseline gap-2">
            <span className="text-base font-semibold tabular">{formatInteger(stocked)}</span>
            <span className="text-muted-foreground text-xs tabular">
              {Math.round(toStock * 100)}%
            </span>
          </div>
          <Meter
            value={toStock}
            tone={toStock >= 1 ? "success" : "brand"}
            className="mt-1 h-1.5"
            label={job.sample === null ? "Booked to stock" : "Made"}
          />
        </Fact>
        <Fact label="Due on">
          <span className="text-base font-semibold tabular">{formatDate(job.dueOn)}</span>
          <DueLabel dueOn={job.dueOn} status={job.status} className="ml-2" />
        </Fact>
        <Fact label="Order">
          {job.orderNo !== null ? (
            <OrderRef
              customerPo={job.customerPo}
              orderNo={job.orderNo}
              lineNo={job.lineNo}
              link={canCall("getSalesOrder")}
            />
          ) : (
            <span className="text-muted-foreground">{sampleText(job.sample) ?? "Stock job"}</span>
          )}
          {job.despatches.length > 0 && (
            <div className="text-muted-foreground mt-0.5 text-xs" data-testid="job-despatches">
              Shipped on{" "}
              {job.despatches.map((d, i) => (
                <span key={d.despatchNo}>
                  {i > 0 && ", "}
                  {canCall("getDespatch") ? (
                    <DespatchLink despatchNo={d.despatchNo}>BOL {d.despatchNo}</DespatchLink>
                  ) : (
                    `BOL ${d.despatchNo}`
                  )}
                </span>
              ))}
            </div>
          )}
        </Fact>
        <Fact label="CAD">
          {job.cadReady ? (
            <>
              Ready
              <span className="text-muted-foreground block text-xs">
                {cadReadyBy(job.cadReady)}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">Not marked ready</span>
          )}
        </Fact>
        <Fact label="Job sheet" className="col-span-2 sm:col-span-1">
          {job.jobSheetPrintedAt ? (
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckIcon className="text-success size-4" />
              Printed {formatDateTime(job.jobSheetPrintedAt)}
            </span>
          ) : isOutstanding(job.status) && job.jobSheetVoidNote !== "" ? (
            <StatusBadge tone="critical" wrap>
              Reprint needed — earlier copy void
            </StatusBadge>
          ) : isOutstanding(job.status) ? (
            <StatusBadge tone="warning">To print</StatusBadge>
          ) : (
            <span className="text-muted-foreground">Not printed</span>
          )}
          <div className="text-muted-foreground mt-0.5 text-xs">
            Raised {formatDate(job.createdAt)}
          </div>
        </Fact>
      </div>
    </section>
  );
}

/** The item and its customer as the job sheet has them: style, size, board, closure. */
function SheetFacts({ job }: { readonly job: WorksOrder }) {
  const result = useAtomValue(jobSheetQuery(job.woNo));
  const sheet = AsyncResult.isSuccess(result) ? result.value : null;
  const inches = (v: number | undefined) =>
    v === undefined ? "…" : v > 0 ? `${inchText(v)}″` : "—";
  const board = sheet?.board ?? null;
  const delivery = sheet?.deliveryAddress ?? sheet?.invoiceAddress ?? null;
  const style = sheet
    ? [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" · ") || "—"
    : "…";
  const closure = sheet
    ? [
        closureLabel[sheet.closure as SpecClosure] ?? sheet.closure,
        sheet.joint !== "none" && `${jointLabel[sheet.joint as SpecJoint] ?? sheet.joint} joint`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "…";
  return (
    <>
      <FactList>
        <FactRow label="Item">
          <ItemRef job={job} />
        </FactRow>
        <FactRow label="Account">
          <span className="font-mono">{job.customerCode ?? "—"}</span>
        </FactRow>
        <FactRow label="Style">{style}</FactRow>
        <FactRow label="Length">{inches(sheet?.length16ths)}</FactRow>
        <FactRow label="Width">{inches(sheet?.width16ths)}</FactRow>
        <FactRow label="Depth">{inches(sheet?.depth16ths)}</FactRow>
        <FactRow label="Glue flap">{inches(sheet?.glueFlap16ths)}</FactRow>
      </FactList>
      <FactList>
        <FactRow label="Customer ref">{job.customerRef || "—"}</FactRow>
        <FactRow label="Customer">{job.customerName ?? "—"}</FactRow>
        <FactRow label="Deliver to">
          {delivery
            ? [delivery.name, delivery.lines[0], delivery.city].filter(Boolean).join(", ")
            : sheet
              ? "—"
              : "…"}
        </FactRow>
        <FactRow label="Board">
          {board
            ? [board.grade, board.fluteCode && `${board.fluteCode} flute`]
                .filter(Boolean)
                .join(" · ")
            : sheet
              ? "—"
              : "…"}
        </FactRow>
        <FactRow label="Supplier">
          {board
            ? board.source === "stock"
              ? `Stock sheet ${board.partNo ?? ""}`.trim()
              : (board.supplierName ?? board.supplierCode ?? "Ordered for the job")
            : sheet
              ? "—"
              : "…"}
        </FactRow>
        <FactRow label="Closure">{closure}</FactRow>
      </FactList>
    </>
  );
}

function ItemRef({ job }: { readonly job: WorksOrder }) {
  const { canCall } = useAccess();
  return job.specNo !== null && canCall("getSpec") ? (
    <SpecLink specNo={job.specNo} versionNo={job.versionNo}>
      {job.partNo}
    </SpecLink>
  ) : (
    <span className="font-mono">{job.partNo}</span>
  );
}

function FactList({ children }: { readonly children: ReactNode }) {
  return <dl className="grid grid-cols-[7.5rem_1fr] content-start gap-x-4 gap-y-1">{children}</dl>;
}

function FactRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate">{children}</dd>
    </div>
  );
}

function Fact({
  label,
  children,
  className,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={`min-w-0 ${className ?? ""}`}>
      <div className="text-muted-foreground mb-0.5 text-xs font-medium">{label}</div>
      {children}
    </div>
  );
}

function JobSkeleton({ woNo }: { readonly woNo: string }) {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
      <PageHeader title={`Job ${woNo}`} description="Loading…" />
      <Skeleton className="h-[92px] rounded-xl" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-96 rounded-xl lg:col-span-2" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}
