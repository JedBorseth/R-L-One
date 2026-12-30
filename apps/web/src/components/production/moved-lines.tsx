import { useAtomSet } from "@effect/atom-react";
import { type BriefMovedLine, type JobsAtRisk, StaffEmail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink, OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { CustomerTold, moveReasonText } from "@/components/orders/new-date";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { setLateOrderStepAtom } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";

/** How many lines the list shows before "Show all". */
const SHOWN = 8;

const isStaffEmail = Schema.is(StaffEmail);

/**
 * The panel is a third to all of the page, whatever its lines say, so the columns are shares of it
 * that add up to 100% at each width (`table-fixed`): long text is cut short, with all of it in the
 * tooltip, and never widens the table.
 */
const columns = {
  order: "w-[21%] @2xl:w-[22%] @5xl:w-[15%]",
  customer: "w-[19%] @2xl:w-[18%] @5xl:w-[20%]",
  due: "w-[21%] @2xl:w-[23%] @5xl:w-[16%]",
  step: "w-[13%] @2xl:w-[16%] @5xl:w-[20%]",
  told: "w-[26%] @2xl:w-[21%] @5xl:w-[29%]",
};
/** Closer columns while the panel is narrow. */
const cell = "overflow-hidden px-1 @2xl:px-2";
/** As wide as its column. */
const whole = "max-w-none text-left";
/** A note after a value, only where the column has room for it. */
const noteWhenWide = "text-muted-foreground ml-2 hidden text-xs @2xl:inline";
const noteWhenWidest = "text-muted-foreground hidden min-w-0 max-w-none text-xs @5xl:block";

/** "1001/2", and which call-off of it: "1001/2, delivery 3". */
const lineName = (line: BriefMovedLine) =>
  `${line.orderNo}/${line.lineNo}${line.callOffSeq === null ? "" : `, delivery ${line.callOffSeq}`}`;

const contactText = (line: BriefMovedLine) =>
  [line.contactName, line.contactPhone, line.contactEmail].filter((t) => t !== "").join(" · ");

/** What happens next and whose job it is: "Call the supplier · ZZ Buyer". */
const stepText = (line: BriefMovedLine) =>
  [line.nextStep, line.ownerName ?? line.owner ?? ""].filter((t) => t !== "").join(" · ");

/**
 * Order lines given a later date than promised, made here or not: why, whether the customer has
 * been told and whom to tell, what happens next and whose job it is.
 */
export function MovedLines({ list }: { readonly list: NonNullable<JobsAtRisk["moved"]> }) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<BriefMovedLine | null>(null);
  const mayEdit = useAccess().canCall("setLateOrderStep");
  const shown = all ? list.rows : list.rows.slice(0, SHOWN);
  return (
    <section aria-label="Later than promised" className="@container">
      <h3 className="mb-1 flex items-baseline gap-2 text-sm font-medium">
        Later than promised
        <span className="text-muted-foreground tabular">{formatInteger(list.count)}</span>
        {list.untold > 0 && (
          <span className="text-critical-ink text-xs">
            {formatInteger(list.untold)} {list.untold === 1 ? "customer" : "customers"} not told
          </span>
        )}
      </h3>
      <Table aria-label="Later than promised" className={cn(condensedTable, "table-fixed")}>
        <TableHeader>
          <TableRow>
            <TableHead className={cn(cell, columns.order)}>Order</TableHead>
            <TableHead className={cn(cell, columns.customer)}>Customer and why</TableHead>
            <TableHead className={cn(cell, columns.due)}>Now due</TableHead>
            <TableHead className={cn(cell, columns.step)}>Next step</TableHead>
            <TableHead className={cn(cell, columns.told)}>Customer told</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((line) => (
            <TableRow key={`${line.salesOrderLineId}-${line.callOffSeq ?? ""}`}>
              <TableCell className={cell}>
                <OneLine
                  className={whole}
                  text={`${lineName(line)} · ${line.woNo === null ? "No job" : `Job ${line.woNo}`}`}
                >
                  <OrderLink orderNo={line.orderNo}>{lineName(line)}</OrderLink>
                  <span className={noteWhenWide}>
                    {line.woNo === null ? (
                      "No job"
                    ) : (
                      <>
                        Job <JobLink woNo={line.woNo} />
                      </>
                    )}
                  </span>
                </OneLine>
              </TableCell>
              <TableCell className={cell}>
                <OneLine
                  className={whole}
                  text={`${line.customerName} · ${moveReasonText(line.dateMove) || "Not said why"}`}
                >
                  {line.customerName}{" "}
                  <span className="text-muted-foreground text-xs">
                    {moveReasonText(line.dateMove) || "Not said why"}
                  </span>
                </OneLine>
              </TableCell>
              <TableCell className={cn(cell, "tabular")}>
                <OneLine
                  className={whole}
                  text={`${formatDate(line.dateMove.dueOn)}, promised ${formatDate(line.dateMove.promisedOn)}, ${formatInteger(line.daysPastPromise)} days later`}
                >
                  {formatDate(line.dateMove.dueOn)}
                  <span className={noteWhenWide}>was {formatDate(line.dateMove.promisedOn)}</span>
                </OneLine>
              </TableCell>
              <TableCell className={cell}>
                {mayEdit ? (
                  <button
                    type="button"
                    className="hover:text-primary block max-w-full cursor-pointer underline decoration-dotted underline-offset-4"
                    aria-label={`Next step for ${lineName(line)}${stepText(line) && `: ${stepText(line)}`}`}
                    onClick={() => setEditing(line)}
                  >
                    <OneLine className={whole}>{stepText(line) || "Set"}</OneLine>
                  </button>
                ) : (
                  <OneLine className={whole}>{stepText(line)}</OneLine>
                )}
              </TableCell>
              <TableCell
                className={cn(cell, "text-xs")}
                title={
                  line.dateMove.customerToldOn === null
                    ? `Not told${contactText(line) && `. Ordered by ${contactText(line)}`}`
                    : undefined
                }
              >
                <span className="flex items-baseline gap-2 whitespace-nowrap">
                  <CustomerTold move={line.dateMove} short tight />
                  {line.dateMove.customerToldOn === null && line.contactName !== "" && (
                    <OneLine className={noteWhenWidest}>{contactText(line)}</OneLine>
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {list.rows.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground -ml-2 h-7 px-2"
          onClick={() => setAll(!all)}
        >
          {all
            ? "Show fewer"
            : list.count > list.rows.length
              ? `Show the first ${list.rows.length}`
              : `Show all ${list.count}`}
        </Button>
      )}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing && (
            <StepForm
              key={editing.salesOrderLineId}
              line={editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function StepForm({
  line,
  onDone,
}: {
  readonly line: BriefMovedLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const save = useAtomSet(setLateOrderStepAtom, { mode: "promiseExit" });
  const [nextStep, setNextStep] = useState(line.nextStep);
  const [owner, setOwner] = useState(line.owner ?? "");
  const [pending, setPending] = useState(false);
  const typedOwner = owner.trim().toLowerCase();
  const badOwner = typedOwner !== "" && !isStaffEmail(typedOwner);
  const contact = contactText(line);

  const submit = async () => {
    if (badOwner || pending) return;
    setPending(true);
    const exit = await save({
      payload: {
        salesOrderLineId: line.salesOrderLineId,
        nextStep: nextStep.trim(),
        owner: typedOwner === "" ? null : typedOwner,
      },
      reactivityKeys: [productionKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Next step saved for ${line.orderNo}/${line.lineNo}`);
      onDone();
    } else {
      toast.error("Couldn't save the next step", { description: describeExit(exit) });
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Next step</DialogTitle>
        <DialogDescription>
          {line.orderNo}/{line.lineNo} for {line.customerName}: {line.description || line.partNo}.
          Promised {formatDate(line.dateMove.promisedOn)}, now {formatDate(line.dateMove.dueOn)}.
          {contact !== "" && ` Ordered by ${contact}.`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-step`}>Next step</Label>
        <Input
          id={`${id}-step`}
          value={nextStep}
          maxLength={200}
          placeholder="Call the supplier Friday for a firm date"
          onChange={(e) => setNextStep(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-owner`}>Whose job</Label>
        <StaffInput
          id={`${id}-owner`}
          fill="email"
          value={owner}
          onChange={setOwner}
          placeholder="Name or email"
          aria-invalid={badOwner}
        />
        {badOwner && (
          <p className="text-critical-ink text-sm">Pick a person, or type their work email.</p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={badOwner || pending}>
          {pending ? "Saving…" : "Save next step"}
        </Button>
      </DialogFooter>
    </form>
  );
}
