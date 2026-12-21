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
import { resourceOf } from "./model";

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

/** A step of the day's plan as the sheet shows its job. */
export const jobOfOperation = (op: ScheduledOperation): JobInfo => ({
  woNo: op.woNo,
  partNo: op.partNo,
  dueOn: op.jobDueOn,
  route: op.route ?? "",
  quantity: op.plannedQty,
});

/** A job due soon, as a line keeps it once it is put there. */
export const sheetJob = (job: UpcomingJob): SheetJob => ({
  id: rowId(),
  woNo: job.woNo,
  partNo: job.partNo,
  dueOn: job.dueOn,
  route: job.route,
  quantity: job.quantity,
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
): ReadonlyArray<JobInfo> => {
  if (line.order !== null) return [];
  // A machine no longer active can still have work planned on it.
  const code = machineOf(line.machine, machines)?.code ?? line.machine.trim().toUpperCase();
  return (orders.get(code) ?? []).map(jobOfOperation);
};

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
    if (op.completedAt !== null) continue;
    if (!(op.plannedOn < day || op.late || op.jobDueOn <= day)) continue;
    if (!jobs.has(op.woNo)) jobs.set(op.woNo, op);
  }
  return [...jobs.values()]
    .sort((a, b) => a.jobDueOn.localeCompare(b.jobDueOn) || a.woNo - b.woNo)
    .map((op) => jobText(jobOfOperation(op)));
};

/** "Temp 3" and the like: the names the sheet gives temps until someone knows theirs. */
const tempNumber = (name: string) => {
  const match = /^temp\s*(\d+)$/i.exec(name.trim());
  return match ? Number(match[1]) : 0;
};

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

/** Puts a job on a line, after its jobs; a job already on the line stays once. */
export const addJob = (
  people: ReadonlyArray<SheetPerson>,
  lineId: string,
  job: SheetJob,
): ReadonlyArray<SheetPerson> =>
  people.map((p) => ({
    ...p,
    lines: p.lines.map((l) =>
      l.id !== lineId || (l.jobs ?? []).some((j) => j.woNo === job.woNo)
        ? l
        : { ...l, jobs: [...(l.jobs ?? []), job] },
    ),
  }));

/** Takes a job put on a line by hand off it. */
export const removeJob = (
  people: ReadonlyArray<SheetPerson>,
  lineId: string,
  jobId: string,
): ReadonlyArray<SheetPerson> =>
  people.map((p) => ({
    ...p,
    lines: p.lines.map((l) =>
      l.id === lineId ? { ...l, jobs: (l.jobs ?? []).filter((j) => j.id !== jobId) } : l,
    ),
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
  const taken = new Set<number>();
  for (const list of orders.values()) for (const op of list) taken.add(op.woNo);
  for (const p of people) for (const l of p.lines) for (const j of l.jobs ?? []) taken.add(j.woNo);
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
  const roster: Array<{ name: string; last: ReadonlyArray<string>; temp: boolean }> = [];
  const onRoster = new Set<string>();
  const enrol = (name: string, last: ReadonlyArray<string>, temp = false) => {
    const key = nameKey(name);
    if (key === "" || onRoster.has(key)) return;
    onRoster.add(key);
    roster.push({ name: name.trim(), last, temp });
  };
  if (previous !== null) {
    for (const person of withTempRows(previous).people) {
      enrol(
        person.operator,
        person.lines.map((l) => machineText(l.machine)).filter((m) => m !== ""),
        person.temp === true,
      );
    }
  } else {
    for (const op of operators) if (op.active) enrol(operatorLabel(op), []);
  }
  for (const entry of crewed.values()) enrol(entry.name, []);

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
  for (const { name, last, temp } of roster) {
    const code = temp ? undefined : codeByName.get(nameKey(name));
    const usualCode = code === undefined ? undefined : usualByOperator.get(code);
    const onCrew = code === undefined ? undefined : crewed.get(code)?.codes;
    add(name, onCrew ?? (last.length > 0 ? last : usualCode ? [usualCode] : []), temp);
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
    temp: [],
    track: track.map((text) => ({ id: rowId(), text })),
    reminders: [],
  };
};

/** A line with these jobs put on it by hand, the key left off when there are none. */
const withJobs = (line: SheetLine, jobs: SheetLine["jobs"]): SheetLine => {
  const { jobs: _, ...rest } = line;
  return jobs === undefined || jobs.length === 0 ? rest : { ...rest, jobs };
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
  if (from === undefined || to === undefined || from === to) return people;
  return people.map((p) => ({
    ...p,
    lines: p.lines.map((l) =>
      l.id === fromId
        ? withJobs({ ...l, machine: to.machine, order: to.order }, to.jobs)
        : l.id === toId
          ? withJobs({ ...l, machine: from.machine, order: from.order }, from.jobs)
          : l,
    ),
  }));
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
