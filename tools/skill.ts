/**
 * The RL One skill for Claude (skills/rl-one): a user guide to every screen, uploaded to
 * claude.ai. See skills/README.md.
 *
 *   pnpm skill index   rewrite skills/rl-one/help/index.md from the pages' front matter
 *   pnpm skill check   front matter, links and the index are right (apps/web's skill test
 *                      also checks every sidebar screen has a page)
 *   pnpm skill zip     build dist/rl-one-skill.zip for upload
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILLS_DIR = join(import.meta.dirname, "..", "skills");
export const SKILL_DIR = join(SKILLS_DIR, "rl-one");
export const HELP_DIR = join(SKILL_DIR, "help");
export const INDEX = join(HELP_DIR, "index.md");
const GENERATED = new Set(["index.md"]);

/** Areas in the order the index lists them; any other folder comes after, by name. */
const AREAS: ReadonlyArray<readonly [folder: string, heading: string]> = [
  ["general", "Getting started, dashboards, reports and setup"],
  ["sales", "Sales and CRM"],
  ["estimating", "Quoting and items"],
  ["production", "Production and the shop floor"],
  ["purchasing-stock", "Purchasing and stock"],
  ["despatch-finance", "Delivery, invoicing and finance"],
];

export const ROLES = [
  "admin",
  "manager",
  "sales",
  "orderdesk",
  "estimating",
  "production",
  "shopfloor",
  "purchasing",
  "warehouse",
  "accounts",
  "readonly",
  "driver",
  "designer",
] as const;

export interface HelpPage {
  /** Path under help/, with forward slashes: `sales/enter-a-sales-order.md`. */
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly screens: ReadonlyArray<string>;
  readonly roles: ReadonlyArray<string>;
  /** Everyday words staff type for the task that its title doesn't say (Help's search reads them). */
  readonly words: ReadonlyArray<string>;
  /** Its section headings, without those most pages have. */
  readonly headings: ReadonlyArray<string>;
  readonly body: string;
}

export interface Problem {
  readonly path: string;
  readonly message: string;
}

/** Sections nearly every page has: they say nothing of what a page is about. */
const COMMON_HEADINGS = new Set([
  "Where",
  "Steps",
  "Good to know",
  "Related",
  "Coming from the old system",
]);

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2");

/**
 * The front matter the guide uses: `key: value` lines, lists either inline
 * (`[a, "b"]`) or as `- item` lines. Not general YAML.
 */
export const parseFrontMatter = (
  text: string,
): { readonly fields: Record<string, string | ReadonlyArray<string>>; readonly body: string } => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { fields: {}, body: text };
  const fields: Record<string, string | Array<string>> = {};
  let list: Array<string> | undefined;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && list) {
      list.push(unquote(item[1] ?? ""));
      continue;
    }
    const pair = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const key = pair[1] ?? "";
    const value = (pair[2] ?? "").trim();
    if (value === "") {
      list = [];
      fields[key] = list;
    } else if (value.startsWith("[") && value.endsWith("]")) {
      list = undefined;
      const inner = value.slice(1, -1).trim();
      fields[key] = inner === "" ? [] : inner.split(",").map(unquote);
    } else {
      list = undefined;
      fields[key] = unquote(value);
    }
  }
  return { fields, body: text.slice(match[0].length) };
};

const markdownFiles = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? markdownFiles(join(dir, entry.name))
        : entry.name.endsWith(".md")
          ? [join(dir, entry.name)]
          : [],
    )
    .sort();

const asString = (value: unknown) => (typeof value === "string" ? value : "");
const asList = (value: unknown): ReadonlyArray<string> => (Array.isArray(value) ? value : []);

/** Every help page but the generated ones, with its front matter. */
export const readHelpPages = (helpDir = HELP_DIR): ReadonlyArray<HelpPage> =>
  markdownFiles(helpDir)
    .map((file) => relative(helpDir, file).split("\\").join("/"))
    .filter((path) => !GENERATED.has(path))
    .map((path) => {
      const { fields, body } = parseFrontMatter(readFileSync(join(helpDir, path), "utf8"));
      return {
        path,
        title: asString(fields.title),
        summary: asString(fields.summary),
        screens: asList(fields.screens),
        roles: asList(fields.roles),
        words: asList(fields.words),
        headings: [...body.matchAll(/^#{2,3} (.+)$/gm)]
          .map(([, heading = ""]) => heading.trim())
          .filter((heading) => !COMMON_HEADINGS.has(heading)),
        body,
      };
    });

const areaOf = (page: HelpPage) => (page.path.includes("/") ? (page.path.split("/")[0] ?? "") : "");

/** help/index.md: every page and its summary, by area, each area's README first. */
export const renderIndex = (pages: ReadonlyArray<HelpPage>): string => {
  const folders = [...new Set(pages.map(areaOf))].filter((f) => f !== "");
  const known = AREAS.map(([folder]) => folder);
  const order = [
    ...known.filter((f) => folders.includes(f)),
    ...folders.filter((f) => !known.includes(f)).sort(),
  ];
  const heading = (folder: string): string => AREAS.find(([f]) => f === folder)?.[1] ?? folder;
  const line = (page: HelpPage) => `- [${page.title}](${page.path}): ${page.summary}`;
  const sections = order.map((folder) => {
    const inArea = pages.filter((p) => areaOf(p) === folder);
    const readme = inArea.filter((p) => p.path === `${folder}/README.md`);
    const rest = inArea
      .filter((p) => p.path !== `${folder}/README.md`)
      .sort((a, b) => a.title.localeCompare(b.title));
    return [`## ${heading(folder)}`, "", ...[...readme, ...rest].map(line)].join("\n");
  });
  const top = pages.filter((p) => areaOf(p) === "");
  return [
    "# RL One help: index",
    "",
    "<!-- Generated by `pnpm skill index` from each page's front matter. Don't edit by hand. -->",
    "",
    "Every page of the RL One user guide, with what it covers. Each area starts with its",
    "README: what the area is for, its screens and its words.",
    "",
    ...(top.length > 0 ? [top.map(line).join("\n"), ""] : []),
    sections.join("\n\n"),
    "",
  ].join("\n");
};

/** Relative links in `body` (from the page at `path`) that point at no file. */
const deadLinks = (helpDir: string, path: string, body: string): ReadonlyArray<string> => {
  const withoutCode = body.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  const targets = [...withoutCode.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map(
    (m) => m[1] ?? "",
  );
  return targets.filter((target) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) return false;
    const file = target.split("#")[0] ?? "";
    return file !== "" && !existsSync(resolve(dirname(join(helpDir, path)), file));
  });
};

/** What is wrong with the guide's pages, apart from screen coverage (see apps/web's test). */
export const checkPages = (helpDir = HELP_DIR): ReadonlyArray<Problem> => {
  const pages = readHelpPages(helpDir);
  const problems: Array<Problem> = [];
  const add = (path: string, message: string) => problems.push({ path, message });
  for (const page of pages) {
    if (page.title === "") add(page.path, "front matter has no title");
    if (page.summary === "") add(page.path, "front matter has no summary");
    if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*\.md$|README\.md$/.test(page.path))
      add(page.path, "file names are lower-case-with-hyphens");
    for (const role of page.roles)
      if (!(ROLES as ReadonlyArray<string>).includes(role)) add(page.path, `unknown role ${role}`);
    for (const screen of page.screens)
      if (!screen.startsWith("/")) add(page.path, `screen ${screen} is not a path`);
    for (const target of deadLinks(helpDir, page.path, page.body))
      add(page.path, `link to ${target} goes nowhere`);
  }
  for (const file of [join(SKILL_DIR, "SKILL.md")]) {
    const body = readFileSync(file, "utf8");
    for (const target of deadLinks(SKILL_DIR, "SKILL.md", body))
      add("../SKILL.md", `link to ${target} goes nowhere`);
  }
  if (!existsSync(INDEX) || readFileSync(INDEX, "utf8") !== renderIndex(pages))
    add("index.md", "out of date: run pnpm skill index");
  return problems;
};

const main = (command: string | undefined) => {
  switch (command) {
    case "index": {
      writeFileSync(INDEX, renderIndex(readHelpPages()));
      console.log(`wrote ${relative(process.cwd(), INDEX)}`);
      return;
    }
    case "check": {
      const problems = checkPages();
      for (const p of problems) console.error(`help/${p.path}: ${p.message}`);
      if (problems.length > 0) process.exit(1);
      console.log(`${readHelpPages().length} help pages OK`);
      return;
    }
    case "zip": {
      const problems = checkPages();
      if (problems.length > 0) {
        for (const p of problems) console.error(`help/${p.path}: ${p.message}`);
        process.exit(1);
      }
      const out = join(import.meta.dirname, "..", "dist", "rl-one-skill.zip");
      mkdirSync(dirname(out), { recursive: true });
      rmSync(out, { force: true });
      execFileSync("zip", ["-qr", out, "rl-one", "-x", "*.DS_Store"], { cwd: SKILLS_DIR });
      console.log(`wrote ${relative(process.cwd(), out)}`);
      return;
    }
    default:
      console.error("usage: pnpm skill index | check | zip");
      process.exit(1);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv[2]);
