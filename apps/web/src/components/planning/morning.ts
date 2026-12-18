import type {
  CrewAssignment,
  DailyListItem,
  DailySheet,
  DailySheetLine,
  DailySheetPerson,
  DailyTempLabour,
  Machine,
  ReferenceCode,
  ScheduledOperation,
  UsualMachine,
} from "@rl-one/domain";
import { stepLine } from "@/components/production/job-step-text";
import { resourceOf } from "./model";

/**
 * The daily tasks sheet: who does what on a day, worked out from the week's crew, each
 * operator's usual machine and the day's plan, then changed freely on the sheet. Beside it:
 * the jobs to keep on track, temp labour, and room to write in. Nothing on it is saved to the
 * plan or the crew. The sheet is kept, one per day, and a new day's starts from the last one
 * kept: whoever was taken off it stays off.
 */

export type { DailySheet };

export type SheetLine = DailySheetLine;
export type SheetPerson = DailySheetPerson;
export type TempLabour = DailyTempLabour;
export type ListItem = DailyListItem;

/** A machine's run order on the day, one line per job not yet done. */
export type RunOrders = ReadonlyMap<string, ReadonlyArray<ScheduledOperation>>;

let nextId = 0;
export const rowId = () => `r${Date.now().toString(36)}${(nextId++).toString(36)}`;

export const emptyLine = (machine = ""): SheetLine => ({
  id: rowId(),
  machine,
  order: null,
  note: "",
});

/** The day's operations still to do, by planning resource, in the board's run order. */
export const runOrders = (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
): RunOrders => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lists = new Map<string, Array<ScheduledOperation>>();
  for (const op of operations) {
    if (op.completedAt !== null) continue;
    const code = resourceOf(op.machineCode, byCode);
    const list = lists.get(code) ?? [];
    list.push(op);
    lists.set(code, list);
  }
  for (const list of lists.values()) {
    list.sort(
      (a, b) =>
        (a.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) -
          (b.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
        a.woNo - b.woNo ||
        a.seq - b.seq,
    );
  }
  return lists;
};

/** The planning resource a typed machine names, or undefined when it names none. */
export const machineOf = (text: string, machines: ReadonlyArray<Machine>): Machine | undefined => {
  const wanted = text.trim().toUpperCase();
  if (wanted === "") return undefined;
  const byCode = new Map(machines.map((m) => [m.code.toUpperCase(), m]));
  const machine = byCode.get(wanted);
  if (machine === undefined) return undefined;
  return byCode.get(resourceOf(machine.code, byCode).toUpperCase()) ?? machine;
};

/** A job as the sheet names it: "FEW8B ZZ Customer PO: 2169632", "1489 Stock". */
const jobText = (op: ScheduledOperation): string => {
  const po = op.customerPo.trim();
  return [op.partNo, op.customerName ?? "Stock", po ? `PO: ${po}` : ""]
    .filter((part) => part.trim() !== "")
    .join(" ");
};

/**
 * A run order as the sheet prints it, a job a line in run order: the item, customer and PO,
 * then the job number, with the step on a job of several
 * ("FEW8B ZZ Customer PO: 271 (job 10235, Step 2/3, after step 1, JLP)").
 */
export const orderText = (operations: ReadonlyArray<ScheduledOperation>): string =>
  operations
    .map((op) => {
      const step = stepLine(op.step);
      return `${jobText(op)} (job ${op.woNo}${step ? `, ${step}` : ""})`;
    })
    .join("\n");

/** What a line's order says: typed by hand, else the run order of its machine. */
export const lineOrder = (
  line: SheetLine,
  machines: ReadonlyArray<Machine>,
  orders: RunOrders,
): string => {
  if (line.order !== null) return line.order;
  // A machine no longer active can still have work planned on it.
  const code = machineOf(line.machine, machines)?.code ?? line.machine.trim().toUpperCase();
  return orderText(orders.get(code) ?? []);
};

const shortDate = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * Keep on track as the plan has it: every job with work still to do that is behind (planned
 * before the day), planned after its due date, or due by the day, soonest due first, as
 * "MMP4C ZZ Customer PO: 18939 (due Dec 9)".
 */
export const trackFromPlan = (
  day: string,
  operations: ReadonlyArray<ScheduledOperation>,
): ReadonlyArray<string> => {
  const jobs = new Map<number, ScheduledOperation>();
  for (const op of operations) {
    if (op.completedAt !== null) continue;
    if (!(op.plannedOn < day || op.late || op.jobDueOn <= day)) continue;
    if (!jobs.has(op.woNo)) jobs.set(op.woNo, op);
  }
  return [...jobs.values()]
    .sort((a, b) => a.jobDueOn.localeCompare(b.jobDueOn) || a.woNo - b.woNo)
    .map((op) => `${jobText(op)} (due ${shortDate.format(new Date(`${op.jobDueOn}T00:00:00Z`))})`);
};

const operatorLabel = (op: ReferenceCode) => op.description.trim() || op.code;
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The sheet as the plan has it. Who is on it: everyone on the last sheet kept (`previous`),
 * so whoever was taken off stays off, and anyone crewed this week; with no sheet kept, every
 * active operator. Each employee gets a line for every machine they are crewed on this week,
 * else the machines they had on the last sheet, else their usual machine, else one line with
 * no machine yet. A machine with work and nobody on it gets a line with no employee.
 * Employees come in board order of their first machine, those with no machine last. Temp
 * labour carries over from the last sheet; Keep on track is the plan's (`track`).
 */
export const sheetFromPlan = ({
  machines,
  orders,
  crew,
  operators,
  usual,
  track,
  previous,
}: {
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly usual: ReadonlyArray<UsualMachine>;
  readonly track: ReadonlyArray<string>;
  readonly previous: DailySheet | null;
}): DailySheet => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const seqOf = (code: string | undefined) =>
    code === undefined
      ? Number.MAX_SAFE_INTEGER
      : (byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER - 1);

  /** Operator codes by name, from the operator list and the crew. */
  const codeByName = new Map<string, string>();
  for (const op of operators) codeByName.set(nameKey(operatorLabel(op)), op.code);
  const crewed = new Map<string, { name: string; codes: Array<string> }>();
  for (const c of crew) {
    const code = resourceOf(c.machineCode, byCode);
    const name = c.operatorName.trim() || c.operatorCode;
    codeByName.set(nameKey(name), c.operatorCode);
    const entry = crewed.get(c.operatorCode) ?? { name, codes: [] };
    if (!entry.codes.includes(code)) entry.codes.push(code);
    crewed.set(c.operatorCode, entry);
  }
  const usualByOperator = new Map(
    usual
      .filter((u) => byCode.get(u.machineCode)?.active === true)
      .map((u) => [u.operatorCode, resourceOf(u.machineCode, byCode)]),
  );
  /** A typed machine as the board knows it, else as typed. */
  const machineText = (text: string) => machineOf(text, machines)?.code ?? text.trim();

  // Who is on the sheet, and the machines they had last time.
  const roster: Array<{ name: string; last: ReadonlyArray<string> }> = [];
  const onRoster = new Set<string>();
  const enrol = (name: string, last: ReadonlyArray<string>) => {
    const key = nameKey(name);
    if (key === "" || onRoster.has(key)) return;
    onRoster.add(key);
    roster.push({ name: name.trim(), last });
  };
  if (previous !== null) {
    for (const person of previous.people) {
      enrol(
        person.operator,
        person.lines.map((l) => machineText(l.machine)).filter((m) => m !== ""),
      );
    }
  } else {
    for (const op of operators) if (op.active) enrol(operatorLabel(op), []);
  }
  for (const entry of crewed.values()) enrol(entry.name, []);

  const people: Array<{ person: SheetPerson; seq: number; name: string }> = [];
  const covered = new Set<string>();
  const add = (operator: string, codes: ReadonlyArray<string>) => {
    const unique = [...new Set(codes)];
    for (const code of unique) covered.add(machineOf(code, machines)?.code ?? code);
    const sorted = unique.sort((a, b) => seqOf(a) - seqOf(b) || a.localeCompare(b));
    people.push({
      person: {
        id: rowId(),
        operator,
        lines: sorted.length > 0 ? sorted.map((code) => emptyLine(code)) : [emptyLine()],
      },
      seq: seqOf(sorted[0]),
      name: nameKey(operator),
    });
  };
  for (const { name, last } of roster) {
    const code = codeByName.get(nameKey(name));
    const usualCode = code === undefined ? undefined : usualByOperator.get(code);
    const onCrew = code === undefined ? undefined : crewed.get(code)?.codes;
    add(name, onCrew ?? (last.length > 0 ? last : usualCode ? [usualCode] : []));
  }
  for (const code of orders.keys()) {
    if (!covered.has(code)) add("", [code]);
  }

  people.sort(
    (a, b) =>
      a.seq - b.seq ||
      Number(a.name === "") - Number(b.name === "") ||
      a.name.localeCompare(b.name),
  );
  return {
    people: people.map((p) => p.person),
    temp: (previous?.temp ?? []).map((t) => ({ ...t, id: rowId() })),
    track: track.map((text) => ({ id: rowId(), text })),
    reminders: [],
  };
};

/** Swaps two lines' machines, and the order that goes with each. */
export const swapMachines = (
  people: ReadonlyArray<SheetPerson>,
  fromId: string,
  toId: string,
): ReadonlyArray<SheetPerson> => {
  const lines = people.flatMap((p) => p.lines);
  const from = lines.find((l) => l.id === fromId);
  const to = lines.find((l) => l.id === toId);
  if (from === undefined || to === undefined || from === to) return people;
  return people.map((p) => ({
    ...p,
    lines: p.lines.map((l) =>
      l.id === fromId
        ? { ...l, machine: to.machine, order: to.order }
        : l.id === toId
          ? { ...l, machine: from.machine, order: from.order }
          : l,
    ),
  }));
};

/** The temp labour total: every count that is a number, added up. */
export const tempTotal = (temp: ReadonlyArray<TempLabour>): number =>
  temp.reduce((sum, t) => {
    const n = Number(t.people.trim());
    return t.people.trim() !== "" && Number.isFinite(n) ? sum + n : sum;
  }, 0);

/**
 * A tone for a machine's stripe: machines doing the same kind of work (the same operation)
 * share one, as a printed sheet colours them.
 */
export const machineTone = (text: string, machines: ReadonlyArray<Machine>, tones: number) => {
  const machine = machineOf(text, machines);
  const key = (machine?.operationCode ?? machine?.code ?? text.trim()).toUpperCase();
  if (key === "") return undefined;
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % tones;
};
