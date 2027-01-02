import { useAtomValue } from "@effect/atom-react";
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
  type LucideIcon,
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
import { type ComponentProps, Fragment, type ReactNode, useState } from "react";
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
  LeftoversTable,
  MaterialIssuesTable,
  PalletsTable,
  ReceiptsTable,
} from "@/components/production/job-detail-tables";
import { JobGapsNote } from "@/components/production/job-gaps-note";
import { JobHoldNotice } from "@/components/production/job-hold";
import { JobInksPanel } from "@/components/production/job-inks";
import { JobNotice } from "@/components/production/job-notice";
import { JobRollPanel } from "@/components/production/job-roll";
import {
  canCancel,
  canChangeShape,
  canReplan,
  isBookable,
  needsCloseOut,
  shippedInFull,
} from "@/components/production/job-rules";
import { SampleBadge, sampleText } from "@/components/production/job-sample";
import { JobSplitNotice } from "@/components/production/job-split-notice";
import { JobStatusTable } from "@/components/production/job-status-table";
import { JobTrimPanel } from "@/components/production/job-trim-panel";
import { type JobStep, nextJobStep } from "@/components/production/next-job-step";
import { NoSpeedNotice } from "@/components/production/no-speed";
import { OrderQuantityNotice } from "@/components/production/order-quantity-notice";
import { ReconciliationsPanel } from "@/components/production/reconciliations-panel";
import { RedoBadge, RedoNotice } from "@/components/production/redo";
import { RunningTimers } from "@/components/production/running-timers";
import { JobSheetGaps } from "@/components/production/sheet-gaps-notice";
import {
  DueLabel,
  isOutstanding,
  Meter,
  WorksOrderStatusBadge,
} from "@/components/production/status";
import { StepsToItem } from "@/components/production/steps-to-item";
import { ToBookToStock } from "@/components/production/to-book-to-stock";
import { useToldChange } from "@/components/production/use-told-change";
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
import { dateTime, formatDate, formatInteger, formatMoney, price } from "@/lib/format";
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
const lifecycle = () => import("@/components/production/job-lifecycle-dialogs");
const ReturnIssueDialog = openedLater(() => lifecycle().then((m) => m.ReturnIssueDialog));
const ReopenJobDialog = openedLater(() => lifecycle().then((m) => m.ReopenJobDialog));
const EditJobDialog = openedLater(() => lifecycle().then((m) => m.EditJobDialog));
const EditBookingDialog = openedLater(() => lifecycle().then((m) => m.EditBookingDialog));
const planning = () => import("@/components/production/job-plan-dialogs");
const ReplanJobDialog = openedLater(() => planning().then((m) => m.ReplanJobDialog));
const CancelJobDialog = openedLater(() => planning().then((m) => m.CancelJobDialog));
const splits = () => import("@/components/production/job-split-dialogs");
const SplitJobDialog = openedLater(() => splits().then((m) => m.SplitJobDialog));
const MergeJobsDialog = openedLater(() => splits().then((m) => m.MergeJobsDialog));
const JobStepsDialog = openedLater(() =>
  import("@/components/production/job-steps-dialog").then((m) => m.JobStepsDialog),
);
const ReconcileJobDialog = openedLater(() =>
  import("@/components/production/reconcile-job").then((m) => m.ReconcileJobDialog),
);
const steps = () => import("@/components/production/route-editor");
const RemoveOperationDialog = openedLater(() => steps().then((m) => m.RemoveOperationDialog));
const EditStepDialog = openedLater(() => steps().then((m) => m.EditStepDialog));
const ChangeMachineDialog = openedLater(() => steps().then((m) => m.ChangeMachineDialog));
const AddOperationDialog = openedLater(() => steps().then((m) => m.AddOperationDialog));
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

type Forms =
  | "assemble"
  | "add"
  | "book"
  | "cancel"
  | "complete"
  | "edit"
  | "hold"
  | "issue"
  | "merge"
  | "newDate"
  | "reconcile"
  | "reopen"
  | "replan"
  | "split"
  | "steps"
  | "stock";

interface Action {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly run: () => unknown;
  readonly disabled?: boolean;
  /** The step it is, for the one that comes next: that one is the main button. */
  readonly step?: JobStep;
}

function MenuAction({
  icon: Icon,
  label,
  run,
  step: _,
  ...item
}: Action & Pick<ComponentProps<typeof DropdownMenuItem>, "variant">) {
  return (
    <DropdownMenuItem onSelect={() => void run()} {...item}>
      <Icon />
      {label}
    </DropdownMenuItem>
  );
}

function JobDetail({ job }: { readonly job: WorksOrder }) {
  const { woNo } = job;
  const { can, canCall, user } = useAccess();
  const [form, setForm] = useState<Forms | null>(null);
  const opens = (which: Forms) => () => setForm(which);
  const dialog = (which: Forms) => ({
    open: form === which,
    onOpenChange: (open: boolean) => setForm((now) => (open ? which : now === which ? null : now)),
  });
  const closeForm = () => setForm(null);
  const [bookingOp, setBookingOp] = useState<number | null>(null);
  const [editingBooking, setEditingBooking] = useState<ProductionBooking | null>(null);
  const [returningIssue, setReturningIssue] = useState<MaterialIssue | null>(null);
  const [splitting, setSplitting] = useState<SplitPalletTarget | null>(null);
  const [sendingOutside, setSendingOutside] = useState<JobOperation | null>(null);
  const [changing, setChanging] = useState<{
    readonly how: "machine" | "step" | "remove";
    readonly op: JobOperation;
  } | null>(null);
  /** The step as the job has it now, so a form open on it sees what someone else changes. */
  const stepForm = (how: "machine" | "step" | "remove") => ({
    job,
    operation:
      changing?.how === how
        ? (job.operations.find((o) => o.id === changing.op.id) ?? changing.op)
        : null,
    onOpenChange: (open: boolean) => !open && setChanging(null),
  });

  const markPrinted = useToldChange(
    markJobSheetPrintedAtom,
    [productionKey],
    "Couldn't mark the job sheet printed",
  );
  const updateJob = useToldChange(
    updateWorksOrderAtom,
    [productionKey, salesOrdersKey, tripsKey],
    "Couldn't change that",
  );
  const stepFailed = "Couldn't change the step";
  const updateOperation = useToldChange(updateJobOperationAtom, [productionKey], stepFailed);
  const completeOperation = useToldChange(completeOperationAtom, [productionKey], stepFailed);
  const setCadReady = useSetCadReady();
  const [printing, setPrinting] = useState(false);

  const kitResult = useAtomValue(kitProgressQuery(woNo));
  const kit = AsyncResult.isSuccess(kitResult) ? kitResult.value : null;
  // A kit job's stock comes from assembling its components, which books its steps too.
  const isKitJob = kit !== null && kit.woNo === woNo;
  const ordinary = !AsyncResult.isInitial(kitResult) && !isKitJob;
  const outworkResult = useAtomValue(outworkQuery({ woNo }));
  const outwork = AsyncResult.isSuccess(outworkResult) ? outworkResult.value : [];
  const bought = outwork.find((i) => i.kind === "whole_item");
  const outstanding = isOutstanding(job.status);
  // A roll planned for the job (card 99) is issued as the run is booked: board is not missing.
  const rollResult = useAtomValue(queryIf(canCall("jobRolls"), () => jobRollsAtom(woNo)));
  const rollPlanned =
    AsyncResult.isSuccess(rollResult) && (rollResult.value?.plans.length ?? 0) > 0;
  const noneIssued = job.needsBoard && job.boardIssuedQty <= 0;
  const boardMissing = outstanding && noneIssued && !rollPlanned;
  const canBook =
    canCall("bookProduction") &&
    outstanding &&
    ordinary &&
    bought === undefined &&
    job.operations.some(isBookable);
  const canIssue = canCall("issueMaterial") && outstanding;
  const canBookToStock = isKitJob
    ? canCall("assembleKits") && outstanding
    : ordinary &&
      canCall("bookToStock") &&
      job.sample === null &&
      job.status !== "cancelled" &&
      !noneIssued;
  const noSteps = job.operations.length === 0;
  // Bought cut to size: it has no steps on purpose.
  const cut = noSteps && arrivesCut(job);
  const canComplete = canCall("completeWorksOrder") && (outstanding || needsCloseOut(job));
  const canEditJob = canCall("updateWorksOrder") && outstanding;
  const canCancelJob = canCall("cancelWorksOrder") && canCancel(job);
  // The date the customer was given, moved for the order line and the job together.
  const dated =
    canCall("rescheduleDeliveries") && outstanding && job.movableLineId
      ? {
          lineId: job.movableLineId,
          dueOn: job.dueOn,
          name: `Job ${woNo} for ${job.customerName ?? "stock"}`,
        }
      : null;
  const mergeableResult = useAtomValue(
    queryIf(canCall("mergeWorksOrders") && canChangeShape(job), () => mergeableJobsQuery(woNo)),
  );
  const mergeable = AsyncResult.isSuccess(mergeableResult) ? (mergeableResult.value ?? []) : [];
  // A job still needing board can go to whoever decides where it comes from.
  const canSendForDecision =
    canSendForBoardDecision(user.permissions) && outstanding && noneIssued && bought === undefined;
  const canOpenItem = job.specNo !== null && canCall("getSpec");

  // The header shows what this job is likely to need now, the next step as the main button; the
  // rest is under More.
  const needsBoard = job.needsBoard && job.boardIssuedQty < (job.boardRequiredQty ?? 1);
  const stockWaiting = isKitJob ? kit.readyQty > 0 : job.madeQty > job.bookedToStockQty;
  const toClose = shippedInFull(job) || needsCloseOut(job);
  const ready = useReadyToShip(job.sample === null ? job.orderNo : null, woNo);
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

  const openBook = (op: JobOperation | null) => {
    setBookingOp(op?.id ?? null);
    setForm("book");
  };
  const openStock = opens(isKitJob ? "assemble" : "stock");
  /** Ticks a step done, or back. The last step completes the job, so it goes through Complete. */
  const onToggleStep = (op: JobOperation) => {
    const complete = op.completedAt === null;
    if (complete && op.seq === Math.max(...job.operations.map((o) => o.seq))) {
      return setForm("complete");
    }
    void completeOperation(
      { operationId: op.id, complete },
      complete ? `Step ${op.seq} complete` : `Step ${op.seq} reopened`,
    );
  };
  const onMarkPrinted = async () => {
    setPrinting(true);
    await markPrinted({ woNo }, `Job sheet for job ${woNo} marked printed`);
    setPrinting(false);
  };

  const issue: Action = {
    step: "issue",
    icon: PackageOpenIcon,
    label: "Issue material",
    run: opens("issue"),
  };
  const stock: Action = {
    step: "stock",
    icon: PackageCheckIcon,
    label: isKitJob ? "Assemble kits" : "Book to stock",
    run: openStock,
  };
  const complete: Action = {
    step: "complete",
    icon: CircleCheckIcon,
    label: outstanding ? "Complete job" : "Close out",
    run: opens("complete"),
  };
  const buttons = [
    canIssue && needsBoard && issue,
    canBook && {
      step: "book" as const,
      icon: ClipboardListIcon,
      label: "Book production",
      run: () => openBook(null),
    },
    canBookToStock && stockWaiting && stock,
    canComplete && toClose && complete,
    canCall("reopenWorksOrder") &&
      job.status === "complete" && {
        icon: RotateCcwIcon,
        label: "Reopen job",
        run: opens("reopen"),
      },
  ].filter((action) => action !== false);
  const notNow = [
    canIssue && !needsBoard && issue,
    canBookToStock && !stockWaiting && stock,
    canComplete && !toClose && complete,
  ].filter((action) => action !== false);
  const newDate = dated && {
    icon: CalendarArrowUpIcon,
    label: "New due date",
    run: opens("newDate"),
  };
  const others = [
    canCall("markJobSheetPrinted") &&
      outstanding &&
      job.jobSheetPrintedAt === null && {
        icon: FileCheckIcon,
        label: "Mark sheet printed",
        run: onMarkPrinted,
        disabled: printing,
      },
    canEditJob && { icon: PencilIcon, label: "Edit job", run: opens("edit") },
    canEditJob && {
      icon: ZapIcon,
      label: job.rush ? "Not rush any more" : "Mark as rush",
      run: () =>
        updateJob(
          { woNo, rush: !job.rush },
          `Job ${woNo} is ${job.rush ? "not rush any more" : "rush"}`,
        ),
    },
    newDate,
    canCall("replanWorksOrder") &&
      canReplan(job) &&
      bought === undefined && {
        icon: CalendarClockIcon,
        label: "Re-plan dates",
        run: opens("replan"),
      },
    canCall("holdWorksOrder") &&
      outstanding && {
        icon: CirclePauseIcon,
        label: job.hold ? "Change hold reason" : "Put job on hold",
        run: opens("hold"),
      },
    canCall("setJobCadReady") &&
      outstanding && {
        icon: DraftingCompassIcon,
        label: job.cadReady ? "CAD not ready any more" : "Mark CAD ready",
        run: () => setCadReady(woNo, !job.cadReady),
      },
    canCall("splitWorksOrder") &&
      canChangeShape(job) &&
      job.quantity > 1 &&
      ordinary && { icon: SplitIcon, label: "Split job", run: opens("split") },
    mergeable.length > 0 && { icon: MergeIcon, label: "Merge jobs", run: opens("merge") },
    canCall("closeOutJob") &&
      job.status !== "cancelled" &&
      ordinary && { icon: ScaleIcon, label: "Reconcile job", run: opens("reconcile") },
  ].filter((action) => action !== false && action !== null);
  const hasMore = notNow.length > 0 || others.some((action) => action !== newDate) || canCancelJob;

  // Steps still to run here with no speed count no run hours in the plan.
  const noSpeed = outstanding
    ? noSpeedWork(
        job.operations
          .filter((op) => op.completedAt === null && op.outsideProcessCode === null)
          .map((op) => ({ ...op, remainingQty: op.plannedQty - op.bookedQty - op.scrappedQty })),
      )
    : [];

  // Leftover costs are zero for staff without costs.view; they see no amount.
  const showCosts = can("costs.view");
  const wasted = job.leftovers.filter((l) => l.disposition === "waste");
  const wasteCost = wasted.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);

  const printLink = { to: "/production/$woNo/print", params: { woNo: String(woNo) } } as const;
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
              Job <span className="font-mono">{woNo}</span>
            </span>
            <WorksOrderStatusBadge status={job.status} />
            <RushBadge rush={job.rush} />
            <RedoBadge redo={job.redoFor} />
            {job.hold && <StatusBadge tone="critical">On hold</StatusBadge>}
            {job.cadReady && <StatusBadge tone="success">CAD ready</StatusBadge>}
            <SampleBadge sample={job.sample} />
            <JobBoardBadge woNo={woNo} outstanding={outstanding} />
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
            · <ItemRef job={job} />
            {job.description ? ` · ${job.description}` : ""}
          </>
        }
        actions={
          <>
            {job.status !== "cancelled" && (
              <Button variant={next === "print" ? "default" : "outline"} asChild>
                <Link {...printLink}>
                  <PrinterIcon />
                  {job.jobSheetPrintedAt === null ? "Print job sheet" : "Reprint job sheet"}
                </Link>
              </Button>
            )}
            {buttons.map(({ icon: Icon, label, run, step }: Action) => (
              <Button
                key={label}
                variant={next === step ? "default" : "outline"}
                onClick={() => void run()}
              >
                <Icon />
                {label}
              </Button>
            ))}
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
                  {notNow.map((action) => (
                    <MenuAction key={action.label} {...action} />
                  ))}
                  {canOpenItem && <DropdownMenuItem asChild>{openItem}</DropdownMenuItem>}
                  {others.map((action) => (
                    <MenuAction key={action.label} {...action} />
                  ))}
                  {canCancelJob && (
                    <>
                      <DropdownMenuSeparator />
                      <MenuAction
                        variant="destructive"
                        icon={XCircleIcon}
                        label="Cancel job"
                        run={opens("cancel")}
                      />
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <RunningTimers woNo={woNo} />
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
        <JobNotice tone="critical" icon={TriangleAlertIcon} data-testid="planned-after-due">
          Due {formatDate(job.dueOn)}, but planned to finish on {lateFinishText(job.lateFinish)}.
        </JobNotice>
      )}
      <RedoNotice redo={job.redoFor} />
      <JobSplitNotice job={job} />
      <OrderQuantityNotice job={job} onEdit={canEditJob ? opens("edit") : undefined} />

      {job.jobSheetVoidNote !== "" && job.jobSheetPrintedAt === null && outstanding && (
        <JobNotice
          role="alert"
          data-testid="job-sheet-void"
          tone="critical"
          icon={FileWarningIcon}
          action={
            <Button size="sm" asChild>
              <Link {...printLink}>
                <PrinterIcon />
                Print job sheet
              </Link>
            </Button>
          }
        >
          <span className="font-medium">Reprint needed — earlier copy void.</span>{" "}
          {job.jobSheetVoidNote}. Print the new sheet and take the old one off the floor.
        </JobNotice>
      )}
      {job.salesOrderLineId !== null && outstanding && <OutdatedVersionNotices filter={{ woNo }} />}
      <ToolingRepairNotices filter={{ woNo }} />
      <JobFloorProblems woNo={woNo} />

      {job.sample && (
        <JobNotice
          icon={FlaskConicalIcon}
          action={
            canCall("listSpecSamples") && (
              <Button size="sm" variant="outline" asChild>
                <Link
                  to="/samples"
                  search={job.customerCode !== null ? { customer: job.customerCode } : {}}
                >
                  See the request
                </Link>
              </Button>
            )
          }
        >
          This job makes {sampleText(job.sample)?.toLowerCase()} of the item for the customer. Its
          boxes don't go into stock: complete the job when they are made.
          {job.sampleNotes.trim() && (
            <span className="mt-1 block font-medium whitespace-pre-wrap">{job.sampleNotes}</span>
          )}
        </JobNotice>
      )}
      {outstanding && bought && (
        <JobNotice icon={TruckIcon}>
          {bought.supplierName} makes the whole item on PO {bought.poNo}. There is nothing to plan
          or book: the job is complete when the goods are received.
        </JobNotice>
      )}
      <SetAsideBoardNotice rows={job.setAsideBoard} />
      {boardMissing && bought === undefined && (
        <JobNotice
          tone="warning"
          icon={TriangleAlertIcon}
          action={
            <>
              {canIssue ? (
                <NoticeButton onClick={opens("issue")}>Issue material</NoticeButton>
              ) : (
                <AskForBoard woNo={woNo} />
              )}
              {canSendForDecision && <SendForBoardDecisionButton woNo={woNo} />}
            </>
          }
        >
          Board has not been issued to this job, so production
          {job.sample === null && " and stock"} can't be booked yet.
          {!canIssue && ` ${whoIssuesBoard()} issues it.`}
        </JobNotice>
      )}
      <ToBookToStock job={job} onBook={canBookToStock && !isKitJob ? openStock : undefined} />
      {ready !== null && <ReadyToShipStep ready={ready} main={next === "ship"} />}
      {shippedInFull(job) && (
        <JobNotice
          icon={TruckIcon}
          action={
            <>
              {canCancelJob && <NoticeButton onClick={opens("cancel")}>Cancel job</NoticeButton>}
              {canComplete && <NoticeButton onClick={opens("complete")}>Complete job</NoticeButton>}
            </>
          }
        >
          {job.orderNo !== null && (
            <OrderRef customerPo={job.customerPo} orderNo={job.orderNo} lineNo={job.lineNo} />
          )}{" "}
          {job.orderClosedShort ? "was closed short" : "has shipped in full"}, but the job is still
          open.{" "}
          {canCancel(job)
            ? "Nobody has started it: cancel it, unless the goods are still wanted for stock. That takes it off Production and the tablets, and frees its board."
            : "Complete it so it leaves Production and the tablets."}
        </JobNotice>
      )}
      {job.status === "complete" && job.completionReason && (
        <JobNotice tone="muted" icon={CircleCheckIcon}>
          Completed with its board not issued or nothing booked: “{job.completionReason}”
        </JobNotice>
      )}
      {needsCloseOut(job) && (
        <JobNotice
          icon={PackageIcon}
          action={canComplete && <NoticeButton onClick={opens("complete")}>Close out</NoticeButton>}
        >
          The order has everything it needs, with {formatInteger(job.leftoverQty)} still on the
          job's pallets. Close the job out to send them to waste or stock.
        </JobNotice>
      )}
    </>
  );

  const details = (
    <>
      <JobFacts job={job} />
      {outstanding && <JobSheetGaps woNo={woNo} />}

      {outstanding && canCall("getJobSheet") && <JobGapsNote woNo={woNo} hasSteps={!noSteps} />}
      {job.specNo !== null && job.versionNo !== null && (
        <MissingSteps
          specNo={job.specNo}
          versionNo={job.versionNo}
          notes={job.jobNotes}
          woNo={woNo}
        />
      )}

      {canCall("listBoardDecisions") && (
        <JobBoardDecisions woNo={woNo} canSend={canSendForDecision} />
      )}
      {kit !== null && (
        <KitProgressPanel kit={kit} currentWoNo={woNo} onAssemble={opens("assemble")} />
      )}

      <Panel
        title="Job status"
        description={`Material in, ${job.operations.length} ${job.operations.length === 1 ? "operation" : "operations"}${job.sample === null ? ", stock out" : ""}`}
        action={
          canCall("addJobOperation") &&
          outstanding && (
            <span className="flex flex-wrap gap-2">
              {canCall("setJobSteps") && noSteps && bought === undefined && !cut && (
                <Button size="sm" onClick={opens("steps")}>
                  <ListOrderedIcon />
                  Set the steps
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={opens("add")}>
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
          onIssue={opens("issue")}
          onBookToStock={openStock}
          canBook={canBook}
          canBookToStock={canBookToStock}
          stockLabel={stock.label}
          onChangeMachine={(op) => setChanging({ how: "machine", op })}
          onEditStep={(op) => setChanging({ how: "step", op })}
          onRemove={(op) => setChanging({ how: "remove", op })}
          onSendOutside={setSendingOutside}
          onBringInHouse={(op) =>
            void updateOperation(
              { operationId: op.id, outsideProcessCode: null },
              `Step ${op.seq} is back on ${op.machineCode}`,
            )
          }
          onToggleComplete={
            canCall("completeOperation") && outstanding && ordinary ? onToggleStep : undefined
          }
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
        <JobBoardPanel woNo={woNo} />
        {!job.needsBoard && <JobCustomerSheetsPanel job={job} />}
        <JobRollPanel woNo={woNo} status={job.status} />
        <JobInksPanel woNo={woNo} status={job.status} />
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
        filter={{ woNo }}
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
          <ReceiptsTable rows={job.receipts} woNo={woNo} empty="Nothing in stock yet" />
        </Panel>
      )}

      <Panel
        title="Pallets"
        description="Finished stock this job put on pallets"
        action={
          job.pallets.some((p) => p.quantity > 0) ? (
            <LabelsButton woNo={woNo}>Print labels</LabelsButton>
          ) : (
            outstanding && (
              <LabelsButton woNo={woNo} ahead>
                Print labels ahead
              </LabelsButton>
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
                    jobNo: woNo,
                  })
              : undefined
          }
        />
        <SplitPalletDialog pallet={splitting} onOpenChange={(o) => !o && setSplitting(null)} />
      </Panel>

      <ReconciliationsPanel woNo={woNo} />

      {job.leftovers.length > 0 && (
        <Panel
          title="Leftover stock"
          description={
            showCosts && wasted.length > 0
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
        recordKey={woNo}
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
        {...dialog("book")}
        onLastStepFinished={canBookToStock && !isKitJob ? opens("stock") : undefined}
      />
      <BookToStockDialog job={job} {...dialog("stock")} />
      <IssueMaterialDialog job={job} {...dialog("issue")} />
      <CompleteJobDialog job={job} {...dialog("complete")} />
      <ReconcileJobDialog job={job} {...dialog("reconcile")} />
      <ReopenJobDialog job={job} {...dialog("reopen")} />
      <EditJobDialog job={job} {...dialog("edit")} />
      <ReplanJobDialog job={job} {...dialog("replan")} />
      <CancelJobDialog job={job} {...dialog("cancel")} />
      <NewDateDialog line={form === "newDate" ? dated : null} onClose={closeForm} />
      <SplitJobDialog job={job} {...dialog("split")} />
      <MergeJobsDialog job={job} candidates={mergeable} {...dialog("merge")} />
      <HoldJobDialog job={form === "hold" ? job : null} onClose={closeForm} />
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
      {isKitJob && <AssembleKitsDialog kit={kit} {...dialog("assemble")} />}
      <AddOperationDialog job={job} {...dialog("add")} />
      <JobStepsDialog job={form === "steps" ? job : null} onClose={closeForm} />
      <ChangeMachineDialog {...stepForm("machine")} />
      <EditStepDialog {...stepForm("step")} />
      <RemoveOperationDialog {...stepForm("remove")} />
      <RaiseOutworkDialog
        target={
          sendingOutside && {
            kind: "step",
            operationId: sendingOutside.id,
            woNo,
            seq: sendingOutside.seq,
            processCode: sendingOutside.outsideProcessCode,
            quantity: sendingOutside.remainingQty,
            itemText: `${job.partNo} ${job.description}`.trim(),
          }
        }
        onClose={() => setSendingOutside(null)}
      />
    </>
  );
}

const NoticeButton = (button: ComponentProps<typeof Button>) => (
  <Button size="sm" variant="outline" {...button} />
);

function LabelsButton({
  woNo,
  ahead = false,
  children,
}: {
  readonly woNo: number;
  /** For pallets not made yet. */
  readonly ahead?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Button variant="outline" size="sm" asChild>
      <Link
        to="/production/$woNo/labels"
        params={{ woNo: String(woNo) }}
        search={ahead ? { ahead } : {}}
      >
        <TagIcon />
        {children}
      </Link>
    </Button>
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
              Printed {dateTime(job.jobSheetPrintedAt)}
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
  /** What the sheet says of it: a dash for nothing, dots until the sheet is here. */
  const said = (text: string | null | undefined) => (sheet ? (text ?? "—") : "…");
  const inches = (v: number | undefined) => said(v && v > 0 ? `${inchText(v)}″` : null);
  const joined = (parts: ReadonlyArray<string | false | null | undefined>, by = " · ") =>
    parts.filter(Boolean).join(by);
  const board = sheet?.board;
  const delivery = sheet?.deliveryAddress ?? sheet?.invoiceAddress;
  return (
    <>
      <FactList>
        <FactRow label="Item">
          <ItemRef job={job} />
        </FactRow>
        <FactRow label="Account">
          <span className="font-mono">{job.customerCode ?? "—"}</span>
        </FactRow>
        <FactRow label="Style">
          {said(sheet && (joined([sheet.styleNo, sheet.styleDescription]) || null))}
        </FactRow>
        <FactRow label="Length">{inches(sheet?.length16ths)}</FactRow>
        <FactRow label="Width">{inches(sheet?.width16ths)}</FactRow>
        <FactRow label="Depth">{inches(sheet?.depth16ths)}</FactRow>
        <FactRow label="Glue flap">{inches(sheet?.glueFlap16ths)}</FactRow>
      </FactList>
      <FactList>
        <FactRow label="Customer ref">{job.customerRef || "—"}</FactRow>
        <FactRow label="Customer">{job.customerName ?? "—"}</FactRow>
        <FactRow label="Deliver to">
          {said(delivery && joined([delivery.name, delivery.lines[0], delivery.city], ", "))}
        </FactRow>
        <FactRow label="Board">
          {said(board && joined([board.grade, board.fluteCode && `${board.fluteCode} flute`]))}
        </FactRow>
        <FactRow label="Supplier">
          {said(
            board &&
              (board.source === "stock"
                ? `Stock sheet ${board.partNo ?? ""}`.trim()
                : (board.supplierName ?? board.supplierCode ?? "Ordered for the job")),
          )}
        </FactRow>
        <FactRow label="Closure">
          {said(
            sheet &&
              joined([
                closureLabel[sheet.closure as SpecClosure] ?? sheet.closure,
                sheet.joint !== "none" &&
                  `${jointLabel[sheet.joint as SpecJoint] ?? sheet.joint} joint`,
              ]),
          )}
        </FactRow>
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
