// Print a Markdown summary of a Playwright JSON report: failed and flaky tests (passed only on
// retry), then the slowest tests. CI appends it to the job summary ($GITHUB_STEP_SUMMARY), so
// flakes hidden by `retries` are seen.
// Usage: node e2e-summary.mjs <results.json>
import { existsSync, readFileSync } from "node:fs";

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.log(`No Playwright JSON report at ${file}: the tests did not get as far as reporting.`);
  process.exit(0);
}

const report = JSON.parse(readFileSync(file, "utf8"));
const tests = [];
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      const results = test.results ?? [];
      tests.push({
        name: `${spec.file}:${spec.line} › ${[...path, spec.title].join(" › ")}`,
        project: test.projectName,
        status: test.status,
        retries: Math.max(0, results.length - 1),
        duration: results.reduce((sum, r) => sum + (r.duration ?? 0), 0),
      });
    }
  }
  for (const child of suite.suites ?? []) walk(child, [...path, child.title]);
};
for (const suite of report.suites ?? []) walk(suite, []);

const shard = report.config?.shard;
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const cell = (text) => text.replaceAll("|", "\\|");
const stats = report.stats ?? {};
const lines = [
  `### Browser tests${shard ? ` (shard ${shard.current}/${shard.total})` : ""}`,
  "",
  `${stats.expected ?? 0} passed, ${stats.flaky ?? 0} flaky, ${stats.unexpected ?? 0} failed, ` +
    `${stats.skipped ?? 0} skipped in ${seconds(stats.duration ?? 0)}.`,
  "",
];

const table = (title, rows) => {
  if (rows.length === 0) return;
  lines.push(`#### ${title}`, "", "| Test | Project | Tries | Time |", "| --- | --- | --- | --- |");
  for (const t of rows) {
    lines.push(`| ${cell(t.name)} | ${t.project} | ${t.retries + 1} | ${seconds(t.duration)} |`);
  }
  lines.push("");
};
table(
  "Failed",
  tests.filter((t) => t.status === "unexpected"),
);
table(
  "Flaky (failed, then passed on retry)",
  tests.filter((t) => t.status === "flaky"),
);
table("Slowest", [...tests].sort((a, b) => b.duration - a.duration).slice(0, 10));

console.log(lines.join("\n"));
