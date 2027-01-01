import { Defs, LinearGradient, Path, Rect, Stop, Svg, Text, View } from "@react-pdf/renderer";
import type { Machine } from "@rl-one/domain";
import type { ReactNode } from "react";
import type { Fit } from "@/components/pdf/kit/fit";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { INK, TINT } from "@/components/pdf/kit/report-table";
import { COLORS, FONT, LEADING, LETTER, type PdfStyle, px } from "@/components/pdf/kit/theme";
import {
  type DailySheet,
  type JobInfo,
  machineOf,
  machineTone,
  type RunOrders,
  runJobs,
  tempCount,
} from "@/components/planning/morning";
import { formatDate, formatInteger } from "@/lib/format";

/**
 * Planning › Daily tasks (the morning sheet) as a PDF: who does what, each machine's jobs in
 * run order with a box to tick, then the jobs to keep on track and reminders, with ruled lines
 * to write on. Shop-floor paperwork, so always one letter page: a long sheet is set smaller
 * (`scale`: type, padding and row heights; the columns keep the page's width) until it fits,
 * which `morningPdfFile` finds by rendering (report-pdf-file.tsx).
 *
 * Takes what the screen holds (the sheet, the machines, the day's run orders) and works the
 * jobs out with the screen's own helpers (`components/planning/morning.ts`).
 */

export interface MorningPrint {
  readonly day: string;
  readonly sheet: DailySheet;
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
}

/** "Friday, December 18, 2026", as the screen's heading. */
const dayTitle = (day: string) =>
  new Intl.DateTimeFormat("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/** The machine stripes, `border-l-sky-500` and on, in the screen's order. */
const TONES = [
  "#0ea5e9",
  "#f43f5e",
  "#f59e0b",
  "#10b981",
  "#8b5cf6",
  "#14b8a6",
  "#f97316",
  "#d946ef",
];

/** The gradient rule under each section's title, as the screen draws it. */
const RULES = {
  who: ["#0ea5e9", "#6366f1", "#8b5cf6"],
  track: ["#f43f5e", "#fb923c", "#fbbf24"],
  forget: ["#8b5cf6", "#d946ef", "#f43f5e"],
} as const;

/** `border-border/80`, `/70`, `/50` over white. */
const RULE_80 = "#d9d7d5";
const RULE_70 = "#dedcda";
const RULE_50 = "#e8e6e4";

/** The page's content width in CSS px, what the columns are laid out in. */
const WIDTH = LETTER.contentWidth / 0.75;

/** A job row: `min-h-7`; taken in, room for the tick box. */
const JOB_ROW = 28;
const TIGHT_JOB_ROW = 20;

/** Column widths in px: Employee 7rem, Machine 6rem, Note 16%, the jobs the rest. */
const EMPLOYEE_W = 112;
const MACHINE_W = 96;
const NOTE_W = WIDTH * 0.16;
const JOBS_W = WIDTH - EMPLOYEE_W - MACHINE_W - NOTE_W;
/** Inside the jobs, the screen's grid of 3.25rem, 1fr, 4rem, 1.3fr, 3.25rem and 1rem, 6px apart. */
const GRID = (() => {
  const inner = JOBS_W - 4 - 8;
  const flexible = inner - (52 + 64 + 52 + 16) - 5 * 6;
  return [52, flexible / 2.3, 64, (flexible * 1.3) / 2.3, 52, 16];
})();

type Scaled = (v: number) => number;

/** Column widths: never scaled, so a sheet set smaller still uses the page's width. */
const w = px;

function Gradient({
  id,
  stops,
  width,
  s,
}: {
  readonly id: string;
  readonly stops: ReadonlyArray<string>;
  readonly width: number;
  readonly s: Scaled;
}) {
  return (
    <Svg
      width={px(width)}
      height={s(3)}
      // On a sheet still too full, react-pdf would squeeze it to no height and fail on that.
      style={{ marginTop: s(4), flexShrink: 0 }}
      viewBox={`0 0 ${width} 3`}
      preserveAspectRatio="none"
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          {stops.map((stop, i) => (
            <Stop key={stop} offset={i / (stops.length - 1)} stopColor={stop} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={width} height={3} rx={1.5} ry={1.5} fill={`url(#${id})`} />
    </Svg>
  );
}

function SectionTitle({
  id,
  width,
  s,
  children,
}: {
  readonly id: keyof typeof RULES;
  readonly width: number;
  readonly s: Scaled;
  readonly children: ReactNode;
}) {
  return (
    <View style={{ marginBottom: s(8) }}>
      <Text style={{ fontSize: s(13), lineHeight: LEADING.snug, fontWeight: 600 }}>{children}</Text>
      <Gradient id={id} stops={RULES[id]} width={width} s={s} />
    </View>
  );
}

/** The ✓ over the tick column (not in the Latin cut of Inter: drawn). */
function TickGlyph({ size }: { readonly size: number }) {
  return (
    <Svg viewBox="0 0 16 16" style={{ width: size, height: size, flexShrink: 0 }}>
      <Path d="M2.5 8.5 L6 12 L13.5 3.5" stroke={COLORS.muted} strokeWidth={2} fill="none" />
    </Svg>
  );
}

export function MorningSheetPdf({
  print: { day, sheet, machines, orders },
  fit,
  onLayout,
}: {
  readonly print: MorningPrint;
  /**
   * How it is set: `scale` multiplies type, padding and row heights (1 is the screen's);
   * `tight` takes in the job rows' height and the gaps first, type left as it is.
   */
  readonly fit: Fit;
  readonly onLayout?: OnLayout | undefined;
}) {
  const s: Scaled = (v) => px(v * fit.scale);
  const gap = fit.tight ? 8 : 12;
  const jobRow = fit.tight ? TIGHT_JOB_ROW : JOB_ROW;
  const gridCell = (i: number, extra: PdfStyle = {}): PdfStyle => ({
    width: w(GRID[i] ?? 0),
    marginRight: i < GRID.length - 1 ? s(6) : 0,
    ...extra,
  });
  const staffed = sheet.people.filter((p) => p.temp !== true && p.operator.trim() !== "").length;
  const machineCount = new Set(
    sheet.people
      .flatMap((p) => p.lines)
      .map((l) => (machineOf(l.machine, machines)?.code ?? l.machine.trim()).toUpperCase())
      .filter(Boolean),
  ).size;

  const stat = (label: string, value: number) => (
    <View key={label} style={{ marginLeft: s(20), alignItems: "flex-end" }}>
      <Text
        style={{
          fontSize: s(9),
          lineHeight: LEADING.snug,
          fontWeight: 500,
          letterSpacing: s(9) * 0.06,
          textTransform: "uppercase",
          color: COLORS.muted,
        }}
      >
        {label}
      </Text>
      <Text style={{ fontSize: s(16), lineHeight: 1.5, fontWeight: 600 }}>
        {formatInteger(value)}
      </Text>
    </View>
  );

  const list = (items: ReadonlyArray<{ id: string; text: string }>, blanks: number) => (
    <View>
      {items.map((item, i) => (
        <View
          key={item.id}
          style={{
            paddingVertical: s(2),
            ...(i > 0 ? { borderTopWidth: px(1), borderTopColor: RULE_70 } : {}),
          }}
        >
          <Text style={{ paddingHorizontal: s(6), paddingVertical: s(4) }}>{item.text}</Text>
        </View>
      ))}
      {Array.from({ length: blanks }, (_, i) => (
        <View
          key={i}
          style={{
            height: s(fit.tight ? 20 : 24),
            ...(items.length > 0 || i > 0
              ? { borderTopWidth: px(1), borderTopColor: RULE_70 }
              : {}),
          }}
        />
      ))}
    </View>
  );

  const halfW = (WIDTH - 16) / 2;
  return (
    <PdfDocument title={`Daily tasks ${dayTitle(day)}`} onLayout={onLayout}>
      <PdfPage fontSize={s(11)} lineHeight={LEADING.snug} onePage>
        <View
          style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}
        >
          <View>
            <Text
              style={{
                fontSize: s(24),
                lineHeight: 1.333,
                fontWeight: 700,
                letterSpacing: s(24) * -0.02,
              }}
            >
              Daily tasks
            </Text>
            <Text
              style={{ fontSize: s(12), lineHeight: 1.333, color: COLORS.muted, marginTop: s(2) }}
            >
              {dayTitle(day)}
            </Text>
          </View>
          <View style={{ flexDirection: "row" }}>
            {stat("People", staffed)}
            {stat("Temps", tempCount(sheet.people))}
            {stat("Machines", machineCount)}
          </View>
        </View>

        <View style={{ marginTop: s(gap) }}>
          <SectionTitle id="who" width={WIDTH} s={s}>
            Who does what
          </SectionTitle>
          <View
            style={{
              flexDirection: "row",
              backgroundColor: TINT.header,
              borderRadius: s(6),
              color: COLORS.muted,
              fontSize: s(10),
              lineHeight: LEADING.snug,
              fontWeight: 600,
            }}
          >
            <Text style={{ width: w(EMPLOYEE_W), paddingHorizontal: s(8), paddingVertical: s(6) }}>
              Employee
            </Text>
            <Text style={{ width: w(MACHINE_W), paddingHorizontal: s(8), paddingVertical: s(6) }}>
              Machine
            </Text>
            <View style={{ width: w(JOBS_W), paddingVertical: s(6), paddingRight: s(4) }}>
              <View style={{ flexDirection: "row", paddingHorizontal: s(4) }}>
                {["Job", "Item", "Due", "Routing"].map((h, i) => (
                  <Text key={h} style={gridCell(i)}>
                    {h}
                  </Text>
                ))}
                <Text style={gridCell(4, { textAlign: "right" })}>Qty</Text>
                <View style={gridCell(5, { alignItems: "center", justifyContent: "center" })}>
                  <TickGlyph size={s(8)} />
                </View>
              </View>
            </View>
            <Text style={{ width: w(NOTE_W), paddingHorizontal: s(8), paddingVertical: s(6) }}>
              Note
            </Text>
          </View>

          {sheet.people.map((person, p) => (
            <View
              key={person.id}
              wrap={false}
              style={{
                flexDirection: "row",
                ...(p > 0 ? { borderTopWidth: px(2), borderTopColor: RULE_80 } : {}),
              }}
            >
              <View
                style={{ width: w(EMPLOYEE_W), paddingHorizontal: s(2), paddingVertical: s(2) }}
              >
                <Text style={{ fontWeight: 600, paddingHorizontal: s(6), paddingTop: s(2) }}>
                  {person.operator}
                </Text>
                {person.temp === true && (
                  <View style={{ flexDirection: "row", marginLeft: s(6), marginTop: s(2) }}>
                    <Text
                      style={{
                        fontSize: s(10),
                        fontWeight: 500,
                        lineHeight: 1.6,
                        paddingHorizontal: s(6),
                        backgroundColor: TINT.header,
                        borderRadius: s(6),
                      }}
                    >
                      Temp
                    </Text>
                  </View>
                )}
              </View>
              <View style={{ flex: 1 }}>
                {person.lines.map((line, i) => {
                  const machine = machineOf(line.machine, machines);
                  const code = machine?.code ?? line.machine.trim().toUpperCase();
                  const tone = machineTone(line.machine, machines, TONES.length);
                  const jobs = [...runJobs(line, machines, orders), ...(line.jobs ?? [])];
                  return (
                    <View
                      key={line.id}
                      style={{
                        flexDirection: "row",
                        ...(i > 0 ? { borderTopWidth: px(1), borderTopColor: RULE_50 } : {}),
                      }}
                    >
                      <View
                        style={{
                          width: w(MACHINE_W),
                          borderLeftWidth: s(3),
                          borderLeftColor:
                            tone === undefined ? COLORS.white : (TONES[tone] ?? COLORS.white),
                          paddingVertical: s(2),
                          paddingRight: s(4),
                          paddingLeft: s(2),
                        }}
                      >
                        <Text
                          style={{ fontWeight: 500, paddingHorizontal: s(4), paddingTop: s(2) }}
                        >
                          {machine?.description.trim() || line.machine}
                        </Text>
                      </View>
                      <View style={{ width: w(JOBS_W), paddingVertical: s(2), paddingRight: s(4) }}>
                        {line.order !== null && (
                          <Text style={{ paddingHorizontal: s(6), paddingVertical: s(2) }}>
                            {line.order}
                          </Text>
                        )}
                        {jobs.map((job, j) => (
                          <JobRow
                            key={`${job.woNo}-${j}`}
                            day={day}
                            job={job}
                            machine={code}
                            divider={j > 0}
                            height={jobRow}
                            s={s}
                            gridCell={gridCell}
                          />
                        ))}
                      </View>
                      <View style={{ width: w(NOTE_W), paddingVertical: s(2), paddingRight: s(4) }}>
                        <Text
                          style={{
                            fontSize: s(10),
                            lineHeight: LEADING.snug,
                            paddingHorizontal: s(6),
                            paddingTop: s(2),
                          }}
                        >
                          {line.note}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
        </View>

        <View style={{ flexDirection: "row", marginTop: s(gap) }}>
          <View style={{ width: w(halfW), marginRight: s(16) }}>
            <SectionTitle id="track" width={halfW} s={s}>
              Keep on track
            </SectionTitle>
            {list(sheet.track, 2)}
          </View>
          <View style={{ width: w(halfW) }}>
            <SectionTitle id="forget" width={halfW} s={s}>
              Don't forget to do
            </SectionTitle>
            {list(sheet.reminders, Math.max(3, 6 - sheet.reminders.length))}
          </View>
        </View>
      </PdfPage>
    </PdfDocument>
  );
}

function JobRow({
  day,
  job,
  machine,
  divider,
  height,
  s,
  gridCell,
}: {
  readonly day: string;
  readonly job: JobInfo;
  readonly machine: string;
  readonly divider: boolean;
  readonly height: number;
  readonly s: Scaled;
  readonly gridCell: (i: number, extra?: PdfStyle) => PdfStyle;
}) {
  const overdue = job.dueOn < day;
  const steps = job.route.split(/\s+/).filter((step) => step !== "");
  return (
    <View
      style={{
        flexDirection: "row",
        minHeight: s(height),
        paddingHorizontal: s(4),
        paddingVertical: s(2),
        ...(divider
          ? { borderTopWidth: px(1), borderTopColor: RULE_50, borderTopStyle: "dashed" }
          : {}),
      }}
    >
      <Text style={gridCell(0, { fontWeight: 600 })}>{job.woNo}</Text>
      <Text style={gridCell(1)}>{job.partNo}</Text>
      <Text style={gridCell(2, overdue ? { color: INK.critical, fontWeight: 700 } : {})}>
        {formatDate(job.dueOn)}
      </Text>
      <Text
        style={gridCell(3, { fontFamily: FONT.mono, fontSize: s(10), lineHeight: LEADING.snug })}
      >
        {steps.length === 0 ? (
          <Text style={{ fontFamily: FONT.sans, color: COLORS.muted }}>—</Text>
        ) : (
          steps.map((step, i) => (
            <Text
              key={`${step}-${i}`}
              style={
                machine !== "" && step.toUpperCase() === machine
                  ? { color: COLORS.foreground, fontWeight: 600 }
                  : { color: COLORS.muted }
              }
            >
              {i > 0 ? " " : ""}
              {step}
            </Text>
          ))
        )}
      </Text>
      <Text style={gridCell(4, { textAlign: "right" })}>{formatInteger(job.quantity)}</Text>
      <View style={gridCell(5, { alignItems: "center", paddingTop: s(2) })}>
        <View
          style={{
            width: s(12),
            height: s(12),
            borderWidth: px(1),
            borderColor: "#76716e",
            borderRadius: s(2),
          }}
        />
      </View>
    </View>
  );
}
