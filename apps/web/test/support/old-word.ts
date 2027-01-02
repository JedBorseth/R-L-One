import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parseSync } from "vite";

/**
 * Finds the word "despatch" (and "dispatch") where a person reads it: string literals,
 * template text and JSX text in the web app, the server and the domain package, and the prose
 * of the RL One skill. RL One says ship, shipment, BOL and "Delivery and invoicing" instead
 * (docs/departures.md, "Ship, not despatch"). Code names are left alone: despatchNo,
 * `despatch.view`, /despatches, despatch_no, a quoted stored value such as "despatched".
 */

export const repoRoot = join(import.meta.dirname, "../../../..");

/** The word as prose: not part of an identifier, a path, a permission key, a slug or a file. */
const word = /(?<![\w/$.-])(?:despatch|dispatch)(?:ed|es|ing|er)?(?![\w-]|\.\w)/i;

/** A stored value written in quotes ("despatch", 'dispatched'): code, not a label. */
const quotedValue = /(["'])[a-z_]+\1/g;

/** Text that is SQL, kept in a plain string rather than an sql`…` template. */
const looksLikeSql = /\b(?:SELECT|FROM|WHERE|CASE WHEN|JOIN)\b/;

/** Object keys whose values are code or search words, not labels. */
const codeKeys = new Set([
  // A record type the server names in an error; the web app turns it into a label (lib/errors.ts).
  "entity",
  // The sidebar's hidden search words: "despatch" stays findable on purpose.
  "keywords",
]);

/** The server's refusals (`shared/refusals.ts`) whose first argument is that `entity`. */
const namesEntity = new Set(["notFound", "invalidState"]);

/** Places the old word must stay, each with why. */
export const allowed: ReadonlyArray<{ readonly file: string; readonly text: string }> = [
  // The skill's trigger words, so a question that says "despatch" still finds the guide.
  { file: "skills/rl-one/SKILL.md", text: "the old system's despatch" },
];

export interface Hit {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function* files(dir: string, ext: RegExp): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path, ext);
    else if (ext.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".gen.ts"))
      yield path;
  }
}

const lineAt = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

/**
 * A string a person might read: it has a space, or starts with a capital letter. A bare
 * lower-case token such as "despatched" is a stored value or a key, not a label.
 */
const readable = (text: string) => /\s/.test(text.trim()) || /^[A-Z]/.test(text.trim());

const isSqlTag = (tag: { type: string; name?: string; object?: unknown }): boolean =>
  (tag.type === "Identifier" && tag.name === "sql") ||
  (tag.type === "MemberExpression" && isSqlTag(tag.object as never));

const keyName = (key: { type?: string; name?: string; value?: unknown } | undefined) =>
  key?.type === "Identifier" ? key.name : typeof key?.value === "string" ? key.value : undefined;

function scanSource(path: string): Hit[] {
  const source = readFileSync(path, "utf8");
  if (!word.test(source)) return [];
  const file = relative(repoRoot, path);
  const { program } = parseSync(path, source, { lang: path.endsWith("x") ? "tsx" : "ts" });
  const hits: Hit[] = [];
  const add = (text: string, start: number) => {
    const prose = text.replace(quotedValue, "");
    if (word.test(prose) && readable(prose) && !looksLikeSql.test(text))
      hits.push({ file, line: lineAt(source, start), text: text.trim().replace(/\s+/g, " ") });
  };
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown> & { type?: string; start: number };
    switch (n.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration":
        if (n.source) return;
        break;
      case "TSImportType":
      case "TSLiteralType":
        return;
      case "TaggedTemplateExpression":
        if (isSqlTag(n.tag as never)) return;
        break;
      case "Property": {
        const key = keyName(n.key as never);
        // A key is code; only its value can be a label.
        if (key === undefined || !codeKeys.has(key)) visit(n.value);
        return;
      }
      case "CallExpression":
        if (namesEntity.has(keyName(n.callee as never) ?? "")) {
          visit((n.arguments as ReadonlyArray<unknown>).slice(1));
          return;
        }
        break;
      case "Literal":
        if (typeof n.value === "string") add(n.value, n.start);
        return;
      case "TemplateElement":
        add((n.value as { cooked?: string | null; raw: string }).cooked ?? "", n.start);
        return;
      case "JSXText":
        add(n.value as string, n.start);
        return;
    }
    for (const [key, value] of Object.entries(n)) if (key !== "type") visit(value);
  };
  visit(program);
  return hits;
}

/**
 * Markdown prose, without code spans, link targets and the screens list of the front matter.
 * A "Coming from the old system" section names the old programs as the old system did, and a
 * line that says what the old system called something may quote its word.
 */
function scanMarkdown(path: string): Hit[] {
  const file = relative(repoRoot, path);
  let oldSystem = false;
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, i) => {
      if (/^#{1,6} /.test(line)) oldSystem = /old system/i.test(line);
      if (oldSystem || /^screens:/.test(line) || /old system[^.]*\b(despatch|dispatch)/i.test(line))
        return [];
      const prose = line
        .replace(/`[^`]*`/g, "")
        .replace(/\]\([^)]*\)/g, "]")
        .replace(quotedValue, "");
      return word.test(prose) ? [{ file, line: i + 1, text: line.trim() }] : [];
    });
}

const isAllowed = (hit: Hit) =>
  allowed.some((a) => a.file === hit.file && hit.text.includes(a.text));

/** Every place a person would read the old word: the web app, the server, the domain, the skill. */
export function scanForOldWord(): Hit[] {
  const ts = ["apps/web/src", "apps/server/src", "packages/domain/src"].flatMap((dir) => [
    ...files(join(repoRoot, dir), /\.tsx?$/),
  ]);
  const md = [...files(join(repoRoot, "skills/rl-one"), /\.md$/)];
  return [...ts.flatMap(scanSource), ...md.flatMap(scanMarkdown)].filter((hit) => !isAllowed(hit));
}
