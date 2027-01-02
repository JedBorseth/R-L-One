import type {
  CrewAssignment,
  DailyListItem,
  DailySheet,
  DailySheetJob,
  DailySheetLine,
  DailySheetPerson,
  Machine,
  ReferenceCode,
  ScheduledOperation,
  UpcomingJob,
  UsualMachine,
} from "@rl-one/domain";
import { dateText } from "@rl-one/domain";
import { formatInteger } from "@/lib/format";
import { grouped, resourceOf, stepsToDo } from "./model";

/**
 * The daily tasks sheet: who does what on a day (staff and temps), worked out from the week's
 * crew, each operator's usual machine and the day's plan, then changed freely on the sheet:
 * jobs due soon can be put on anyone's line. Under it: the jobs to keep on track and room to
 * write in. Nothing on it is saved to the plan or the crew. The sheet is kept, one per day,
 * and a new day's starts from the last one kept: whoever was taken off it stays off.
 */

export type { DailySheet };

export type SheetLine = DailySheetLine;
export type SheetPerson = DailySheetPerson;
export type ListItem = DailyListItem;
export type SheetJob = DailySheetJob;

/** A job as the sheet shows it: job number, item, due date, route and quantity. */
export interface JobInfo {
  readonly woNo: number;
  readonly partNo: string;
  readonly dueOn: string;
  readonly route: string;
  readonly quantity: number;
}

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
export const runOrders: (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
) => RunOrders = stepsToDo;

/** The planning resource a typed machine names, or undefined when it names none. */
export const machineOf = (text: string, machines: ReadonlyArray<Machine>): Machine | undefined => {
  const byCode = new Map(machines.map((m) => [m.code.toUpperCase(), m]));
  const machine = byCode.get(text.trim().toUpperCase());
  return machine && (byCode.get(resourceOf(machine.code, byCode).toUpperCase()) ?? machine);
};

/** Its code; what was typed when it names none: one no longer active can still have work on it. */
export const machineCodeOf = (text: string, machines: ReadonlyArray<Machine>): string =>
  machineOf(text, machines)?.code ?? text.trim().toUpperCase();

/** A step of the day's plan as the sheet shows its job. */
const jobOfOperation = (op: ScheduledOperation): JobInfo => ({
  woNo: op.woNo,
  partNo: op.partNo,
  dueOn: op.jobDueOn,
  route: op.route ?? "",
  quantity: op.plannedQty,
});

/** A job due soon, as a line keeps it once it is put there. */
export const sheetJob = ({ woNo, partNo, dueOn, route, quantity }: UpcomingJob): SheetJob => ({
  id: rowId(),
  woNo,
  partNo,
  dueOn,
  route,
  quantity,
});

/** A job on one line of text: "Job 10234 · FEW8B · due 12/09/26 · JLP GL1 · qty 2,000". */
export const jobText = (job: JobInfo): string =>
  [
    `Job ${job.woNo}`,
    job.partNo.trim(),
    `due ${dateText(job.dueOn)}`,
    job.route.trim(),
    `qty ${formatInteger(job.quantity)}`,
  ]
    .filter((part) => part !== "")
    .join(" · ");

/**
 * The jobs a line's machine runs on the day, in run order; none once its order is typed over.
 * A typed machine follows its run order too.
 */
export const runJobs = (
  line: SheetLine,
  machines: ReadonlyArray<Machine>,
  orders: RunOrders,
): ReadonlyArray<JobInfo> =>
  line.order !== null
    ? []
    : (orders.get(machineCodeOf(line.machine, machines)) ?? []).map(jobOfOperation);

/** What a line's order says as text: typed by hand, else its jobs a line each. */
export const lineOrder = (
  line: SheetLine,
  machines: ReadonlyArray<Machine>,
  orders: RunOrders,
): string =>
  line.order ?? [...runJobs(line, machines, orders), ...(line.jobs ?? [])].map(jobText).join("\n");

/**
 * Keep on track as the plan has it: every job with work still to do that is behind (planned
 * before the day), planned after its due date, or due by the day, soonest due first, as
 * "Job 10234 · MMP4C · due 12/09/26 · JLP GL1 · qty 2,000".
 */
export const trackFromPlan = (
  day: string,
  operations: ReadonlyArray<ScheduledOperation>,
): ReadonlyArray<string> => {
  const jobs = new Map<number, ScheduledOperation>();
  for (const op of operations) {
    const due = op.plannedOn < day || op.late || op.jobDueOn <= day;
    if (op.completedAt === null && due && !jobs.has(op.woNo)) jobs.set(op.woNo, op);
  }
  return [...jobs.values()]
    .sort((a, b) => a.jobDueOn.localeCompare(b.jobDueOn) || a.woNo - b.woNo)
    .map((op) => jobText(jobOfOperation(op)));
};

/** "Temp 3" and the like: the names the sheet gives temps until someone knows theirs. */
const tempNumber = (name: string) => Number(/^temp\s*(\d+)$/i.exec(name.trim())?.[1] ?? 0);

/** The name for the next temp: one past the highest "Temp N" on the sheet. */
export const nextTempName = (people: ReadonlyArray<SheetPerson>) =>
  `Temp ${Math.max(0, ...people.map((p) => tempNumber(p.operator))) + 1}`;

/** A new temp row, with one line and no machine yet. */
export const newTemp = (people: ReadonlyArray<SheetPerson>): SheetPerson => ({
  id: rowId(),
  operator: nextTempName(people),
  temp: true,
  lines: [emptyLine()],
});

/** How many temps the sheet has on it. */
export const tempCount = (people: ReadonlyArray<SheetPerson>) =>
  people.filter((p) => p.temp === true).length;

/**
 * A sheet kept when temp labour was counted by machine ("Gluing: 2") with each temp as a row
 * of its own: "Temp 1", "Temp 2", … on that machine, the count's note on each. A count that is
 * not a whole number from 1 to 20 makes one row, the count in its note.
 */
export const withTempRows = (sheet: DailySheet): DailySheet => {
  if (sheet.temp.length === 0) return sheet;
  let n = Math.max(0, ...sheet.people.map((p) => tempNumber(p.operator)));
  const rows = sheet.temp.flatMap((t): Array<SheetPerson> => {
    const typed = t.people.trim();
    const count = Number(typed);
    const whole = typed !== "" && Number.isInteger(count) && count >= 1 && count <= 20;
    const note = [whole || typed === "" ? "" : `${typed} temps`, t.note.trim()]
      .filter((part) => part !== "")
      .join(", ");
    return Array.from({ length: whole ? count : 1 }, () => ({
      id: rowId(),
      operator: `Temp ${++n}`,
      temp: true,
      lines: [{ ...emptyLine(t.machine.trim()), note }],
    }));
  });
  return { ...sheet, people: [...sheet.people, ...rows], temp: [] };
};

/** The people with one of their lines changed. */
export const changeLine = (
  people: ReadonlyArray<SheetPerson>,
  lineId: string,
  change: (line: SheetLine) => SheetLine,
): ReadonlyArray<SheetPerson> =>
  people.map((p) => ({ ...p, lines: p.lines.map((l) => (l.id === lineId ? change(l) : l)) }));

/** Puts a job on a line, after its jobs; a job already on the line stays once. */
export const addJob = (
  people: ReadonlyArray<SheetPerson>,
  lineId: string,
  job: SheetJob,
): ReadonlyArray<SheetPerson> =>
  changeLine(people, lineId, (l) =>
    l.jobs?.some((j) => j.woNo === job.woNo) ? l : { ...l, jobs: [...(l.jobs ?? []), job] },
  );

/** Takes a job put on a line by hand off it. */
export const removeJob = (
  people: ReadonlyArray<SheetPerson>,
  lineId: string,
  jobId: string,
): ReadonlyArray<SheetPerson> =>
  changeLine(people, lineId, (l) => ({
    ...l,
    jobs: (l.jobs ?? []).filter((j) => j.id !== jobId),
  }));

/**
 * The jobs due soon that are not on the day yet: neither in the day's run order nor put on a
 * line by hand. Soonest due first, as the server lists them.
 */
export const jobsNotOnSheet = (
  upcoming: ReadonlyArray<UpcomingJob>,
  orders: RunOrders,
  people: ReadonlyArray<SheetPerson>,
): ReadonlyArray<UpcomingJob> => {
  const taken = new Set(
    [
      ...[...orders.values()].flat(),
      ...people.flatMap((p) => p.lines.flatMap((l) => l.jobs ?? [])),
    ].map((job) => job.woNo),
  );
  return upcoming.filter((j) => !taken.has(j.woNo));
};

const operatorLabel = (op: ReferenceCode) => op.description.trim() || op.code;
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The sheet as the plan has it. Who is on it: everyone on the last sheet kept (`previous`),
 * temps included, so whoever was taken off stays off, and anyone crewed this week; with no
 * sheet kept, every active operator. Each employee gets a line for every machine they are
 * crewed on this week, else the machines they had on the last sheet, else their usual machine,
 * else one line with no machine yet. A machine with work and nobody on it gets a line with no
 * employee. Employees come in board order of their first machine, those with no machine last.
 * Keep on track is the plan's (`track`); jobs put on lines by hand stay with their day.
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
  for (const c of crew)
    codeByName.set(nameKey(c.operatorName.trim() || c.operatorCode), c.operatorCode);
  const crewed = grouped(crew, (c) => c.operatorCode);
  const usualByOperator = new Map(
    usual
      .filter((u) => byCode.get(u.machineCode)?.active === true)
      .map((u) => [u.operatorCode, resourceOf(u.machineCode, byCode)]),
  );

  // Who is on the sheet by the name they go by, and the machines they had last time.
  const roster = new Map<string, { name: string; last: ReadonlyArray<string>; temp: boolean }>();
  const enrol = (name: string, last: ReadonlyArray<string> = [], temp = false) => {
    const key = nameKey(name);
    if (key !== "" && !roster.has(key)) roster.set(key, { name: name.trim(), last, temp });
  };
  if (previous === null) {
    for (const op of operators) if (op.active) enrol(operatorLabel(op));
  } else {
    for (const { operator, lines, temp } of withTempRows(previous).people) {
      // A typed machine as the board knows it, else as typed.
      const had = lines.map((l) => machineOf(l.machine, machines)?.code ?? l.machine.trim());
      enrol(
        operator,
        had.filter((code) => code !== ""),
        temp === true,
      );
    }
  }
  for (const [code, [first]] of crewed) enrol(first?.operatorName.trim() || code);

  const people: Array<{ person: SheetPerson; seq: number; name: string }> = [];
  const covered = new Set<string>();
  const add = (operator: string, codes: ReadonlyArray<string>, temp = false) => {
    const unique = [...new Set(codes)];
    for (const code of unique) covered.add(machineOf(code, machines)?.code ?? code);
    const sorted = unique.sort((a, b) => seqOf(a) - seqOf(b) || a.localeCompare(b));
    people.push({
      person: {
        id: rowId(),
        operator,
        ...(temp ? { temp: true } : {}),
        lines: sorted.length > 0 ? sorted.map((code) => emptyLine(code)) : [emptyLine()],
      },
      seq: seqOf(sorted[0]),
      name: nameKey(operator),
    });
  };
  for (const [key, { name, last, temp }] of roster) {
    const code = temp ? undefined : codeByName.get(key);
    const usualCode = code && usualByOperator.get(code);
    const onCrew = code && crewed.get(code)?.map((c) => resourceOf(c.machineCode, byCode));
    add(name, onCrew || (last.length > 0 ? last : usualCode ? [usualCode] : []), temp);
  }
  for (const code of orders.keys()) if (!covered.has(code)) add("", [code]);

  people.sort(
    (a, b) =>
      a.seq - b.seq ||
      Number(a.name === "") - Number(b.name === "") ||
      a.name.localeCompare(b.name),
  );
  return {
    people: people.map((p) => p.person),
    temp: [],
    track: track.map((text) => ({ id: rowId(), text })),
    reminders: [],
  };
};

/** Swaps two lines' machines, and the order and jobs put there that go with each. */
export const swapMachines = (
  people: ReadonlyArray<SheetPerson>,
  fromId: string,
  toId: string,
): ReadonlyArray<SheetPerson> => {
  const lines = people.flatMap((p) => p.lines);
  const from = lines.find((l) => l.id === fromId);
  const to = lines.find((l) => l.id === toId);
  if (!from || !to || from === to) return people;
  const give = (line: SheetLine, { machine, order, jobs }: SheetLine): SheetLine => {
    const { jobs: _, ...rest } = line;
    return { ...rest, machine, order, ...(jobs?.length ? { jobs } : {}) };
  };
  return changeLine(
    changeLine(people, fromId, (l) => give(l, to)),
    toId,
    (l) => give(l, from),
  );
};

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
