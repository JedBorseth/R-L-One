/**
 * How a row of the sales team's Notion CRM ("Sales CRM" in R&L Pipeline) becomes an RL One
 * account. Pure functions over the export `tools/notion-export/pull.py` writes: one JSON file
 * of database rows and one file of page blocks per row. See docs/notion-import.md.
 */
import type { PipelineStage } from "@rl-one/domain";
import * as Schema from "effect/Schema";

// ---- the export's shapes ---------------------------------------------------------------

const RichText = Schema.Array(Schema.Struct({ plain_text: Schema.String }));
const Person = Schema.Struct({
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  person: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ email: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
  ),
});
const Named = Schema.NullOr(Schema.Struct({ name: Schema.String }));
const DateValue = Schema.NullOr(Schema.Struct({ start: Schema.String }));

/** One property of a row. Only the types the Sales CRM uses are read; the rest are ignored. */
const Property = Schema.Union([
  Schema.Struct({ type: Schema.Literal("title"), title: RichText }),
  Schema.Struct({ type: Schema.Literal("rich_text"), rich_text: RichText }),
  Schema.Struct({ type: Schema.Literal("status"), status: Named }),
  Schema.Struct({ type: Schema.Literal("select"), select: Named }),
  Schema.Struct({ type: Schema.Literal("people"), people: Schema.Array(Person) }),
  Schema.Struct({ type: Schema.Literal("date"), date: DateValue }),
  Schema.Struct({ type: Schema.Literal("email"), email: Schema.NullOr(Schema.String) }),
  Schema.Struct({
    type: Schema.Literal("phone_number"),
    phone_number: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("url"), url: Schema.NullOr(Schema.String) }),
  Schema.Struct({ type: Schema.Literal("number"), number: Schema.NullOr(Schema.Number) }),
  Schema.Struct({ type: Schema.Literal("created_time"), created_time: Schema.String }),
  Schema.Struct({ type: Schema.String }),
]);
type Property = typeof Property.Type;

export const NotionRow = Schema.Struct({
  id: Schema.String,
  archived: Schema.optionalKey(Schema.Boolean),
  in_trash: Schema.optionalKey(Schema.Boolean),
  created_time: Schema.String,
  properties: Schema.Record(Schema.String, Property),
});
export type NotionRow = typeof NotionRow.Type;

export const NotionDatabaseFile = Schema.Struct({ rows: Schema.Array(NotionRow) });

/** A page block: its type, and its children when the export read them. */
const Block = Schema.Struct({
  type: Schema.String,
  children: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});
/** The text a block of any type keeps under its type's name, and a to-do's tick. */
const BlockText = Schema.Struct({
  rich_text: Schema.optionalKey(RichText),
  checked: Schema.optionalKey(Schema.Boolean),
});
const decodeBlock = Schema.decodeUnknownOption(Block);
const decodeBlockText = Schema.decodeUnknownOption(BlockText);

/** A page's blocks file, as the export wrote it. */
export const NotionBlocks = Schema.Array(Schema.Unknown);

// ---- reading a row ---------------------------------------------------------------------

const plain = (parts: ReadonlyArray<{ readonly plain_text: string }>) =>
  parts
    .map((p) => p.plain_text)
    .join("")
    .trim();

/** A property's value as text ("" when empty or missing). */
export const textOf = (property: Property | undefined): string => {
  if (property === undefined) return "";
  if ("title" in property) return plain(property.title);
  if ("rich_text" in property) return plain(property.rich_text);
  if ("status" in property) return property.status?.name.trim() ?? "";
  if ("select" in property) return property.select?.name.trim() ?? "";
  if ("date" in property) return property.date?.start.slice(0, 10) ?? "";
  if ("email" in property) return property.email?.trim() ?? "";
  if ("phone_number" in property) return property.phone_number?.trim() ?? "";
  if ("url" in property) return property.url?.trim() ?? "";
  if ("number" in property) return property.number === null ? "" : String(property.number);
  if ("created_time" in property) return property.created_time;
  return "";
};

export interface NotionPerson {
  readonly name: string;
  readonly email: string;
}

const peopleOf = (property: Property | undefined): ReadonlyArray<NotionPerson> =>
  property !== undefined && "people" in property
    ? property.people.map((p) => ({
        name: (p.name ?? "").trim(),
        email: (p.person?.email ?? "").trim().toLowerCase(),
      }))
    : [];

/** A Sales CRM row, read. */
export interface NotionCompany {
  readonly pageId: string;
  readonly name: string;
  readonly status: string;
  /** Who looks after it, first named first. */
  readonly holders: ReadonlyArray<NotionPerson>;
  /** The free-text Contact column: one or more people's names. */
  readonly contact: string;
  readonly email: string;
  readonly phone: string;
  readonly address: string;
  readonly website: string;
  /** When the row was added to Notion. */
  readonly addedAt: string;
  readonly lastContactOn: string;
  readonly expectedCloseOn: string;
  readonly estimatedValue: string;
}

export const readCompany = (row: NotionRow): NotionCompany => {
  const p = row.properties;
  return {
    pageId: row.id,
    name: textOf(p["Company Name"]),
    status: textOf(p.Status),
    holders: peopleOf(p["Account Holder"]),
    contact: textOf(p.Contact),
    email: textOf(p.Email),
    phone: textOf(p.Phone),
    address: textOf(p.Address),
    website: textOf(p.Website),
    addedAt: textOf(p.Added) || row.created_time,
    lastContactOn: textOf(p["Last Contact"]),
    expectedCloseOn: textOf(p["Expected Close"]),
    estimatedValue: textOf(p["Estimated Value"]),
  };
};

// ---- status --------------------------------------------------------------------------

/**
 * Notion's status as a pipeline stage. "Owned" is an account sales already trades with, so it
 * is a customer and has no stage; "Available" is a lead no one has taken yet (it has no rep).
 * A row with no status is a lead.
 */
export const stageOf = (
  status: string,
): { readonly stage: PipelineStage | null; readonly owned: boolean; readonly known: boolean } => {
  switch (status.trim().toLowerCase()) {
    case "owned":
      return { stage: null, owned: true, known: true };
    case "":
    case "lead":
    case "available":
      return { stage: "lead", owned: false, known: true };
    case "qualified":
      return { stage: "qualified", owned: false, known: true };
    case "quoted":
      return { stage: "quoted", owned: false, known: true };
    case "follow up":
      return { stage: "follow_up", owned: false, known: true };
    case "not a fit":
      return { stage: "not_a_fit", owned: false, known: true };
    case "lost":
      return { stage: "lost", owned: false, known: true };
    default:
      return { stage: "lead", owned: false, known: false };
  }
};

// ---- people --------------------------------------------------------------------------

/**
 * The people the Contact column names: "Jane Doe, Sam Roe", "Jane & Sam Roe", one per line.
 * A part with no letters ("-", "?") is dropped.
 */
export const splitContacts = (text: string): ReadonlyArray<string> =>
  text
    .split(/\s*(?:[,;/\n&+]|\band\b)\s*/i)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => /\p{L}/u.test(part));

/** "Jane van Doe" -> forename "Jane", surname "van Doe"; one word is a surname alone. */
export const splitName = (
  name: string,
): { readonly forename: string; readonly surname: string } => {
  const words = name.trim().split(/\s+/);
  if (words.length <= 1) return { forename: "", surname: words[0] ?? "" };
  return { forename: words[0]!, surname: words.slice(1).join(" ") };
};

/** A person's name compared without case, spacing or punctuation. */
export const personKey = (forename: string, surname: string) =>
  `${forename} ${surname}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// ---- matching an account ---------------------------------------------------------------

const LEGAL_WORDS = new Set([
  "the",
  "ltd",
  "limited",
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "llc",
  "lp",
  "ulc",
  "llp",
  "plc",
  "enterprises",
  "mfg",
  "manufacturing",
  "group",
]);

/**
 * A company name compared without case, punctuation or the words a legal name adds:
 * "Acme Mfg. Ltd." and "ACME" are the same. "&" and "and" are the same.
 */
export const companyKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w !== "" && !LEGAL_WORDS.has(w))
    .join(" ");

/** Words too common in company names to say two are the same. */
const COMMON_WORDS = new Set([
  "packaging",
  "products",
  "product",
  "industries",
  "industrial",
  "supplies",
  "supply",
  "canada",
  "canadian",
  "systems",
  "solutions",
  "services",
  "sales",
  "distributors",
  "distribution",
  "international",
  "farms",
  "foods",
  "pacific",
  "west",
  "coast",
  "north",
  "valley",
  "fraser",
]);

/**
 * A looser key: bracketed asides dropped ("Zed Screen (DBA …)") and the spaces too
 * ("Zed Beverage" is "ZedBeverage").
 */
export const compactKey = (name: string) =>
  companyKey(name.replace(/\([^)]*\)?/g, " ")).replace(/ /g, "");

/**
 * One name is the other with words added at the end: "Quill Express" and "Quill Express
 * Canada". The shorter must say enough on its own: two words, or one of five letters or more.
 */
export const startsTheOther = (a: string, b: string) => {
  const x = companyKey(a.replace(/\([^)]*\)?/g, " "))
    .split(" ")
    .filter(Boolean);
  const y = companyKey(b.replace(/\([^)]*\)?/g, " "))
    .split(" ")
    .filter(Boolean);
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length === 0 || short.length === long.length) return false;
  if (short.length === 1 && (short[0]!.length < 5 || COMMON_WORDS.has(short[0]!))) return false;
  return short.every((word, i) => long[i] === word);
};

/** The names a company goes by: its own and each bracketed aside ("Q-Pac (Quillon Pacific)"). */
export const namesOf = (name: string): ReadonlyArray<string> => [
  name,
  ...[...name.matchAll(/\(([^)]*)\)?/g)]
    .map((m) => m[1]!.trim())
    // "(Canada)" or "(QX?)" says too little to find an account by.
    .filter((alias) => compactKey(alias).length >= 5 && !COMMON_WORDS.has(companyKey(alias))),
];

/** The two names share a distinctive word of four letters or more. */
export const shareAWord = (a: string, b: string) => {
  const words = (name: string) =>
    new Set(
      companyKey(name.replace(/[()]/g, " "))
        .split(" ")
        .filter((w) => w.length >= 4 && !COMMON_WORDS.has(w)),
    );
  const x = words(a);
  return [...words(b)].some((w) => x.has(w));
};

/** Mail services many companies share: a matching address there says nothing about who. */
const SHARED_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "hotmail.ca",
  "outlook.com",
  "live.com",
  "live.ca",
  "msn.com",
  "yahoo.com",
  "yahoo.ca",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "shaw.ca",
  "telus.net",
  "telus.com",
  "rogers.com",
  "sympatico.ca",
  "protonmail.com",
  "proton.me",
  "hubdoc.com",
  "app.hubdoc.com",
  "rlpackaging.ca",
]);

/** The company domains in an email field ("a@x.com; b@y.com"), shared mail services left out. */
export const companyDomains = (emails: string): ReadonlyArray<string> => [
  ...new Set(
    emails
      .toLowerCase()
      .split(/[\s;,]+/)
      .map((e) => e.split("@")[1]?.replace(/[>.]+$/, "") ?? "")
      .filter((d) => d.includes(".") && !SHARED_DOMAINS.has(d)),
  ),
];

/** The website's domain without "www." ("" when there is none). */
export const websiteDomain = (url: string) => {
  const trimmed = url.trim();
  if (trimmed === "") return "";
  try {
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return "";
  }
};

// ---- a new account's code --------------------------------------------------------------

/**
 * A code for a new prospect in the house style (three letters and three digits, "ACM001"):
 * the initials of the name's first three words, or the first letters of a shorter name, and
 * the lowest number free.
 */
export const codeFor = (name: string, taken: ReadonlySet<string>): string => {
  const words = companyKey(name)
    .normalize("NFD")
    .replace(/[^a-z0-9 ]/g, "")
    .split(" ")
    .filter(Boolean);
  let letters =
    words.length >= 3
      ? words
          .slice(0, 3)
          .map((w) => w[0])
          .join("")
      : "";
  if (letters === "") {
    const joined = words.join("");
    letters = words.length === 2 ? `${words[0]![0]}${words[1]!.slice(0, 2)}` : joined.slice(0, 3);
  }
  letters = letters.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (letters.length < 3) letters = letters.padEnd(3, "X");
  for (let n = 1; ; n++) {
    const code = `${letters}${String(n).padStart(3, "0")}`;
    if (!taken.has(code)) return code;
  }
};

// ---- an address in one line ------------------------------------------------------------

/**
 * The Address column holds one line, "123 Main St, Abbotsford, BC V2S 1A1": as the
 * lines `parseAddress` reads (street lines, then "City, PROV" or the city alone).
 */
export const addressLines = (address: string): ReadonlyArray<string> => {
  const parts = address
    .split(/\s*(?:,|\n)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts;
};

/** A Canadian postcode or US ZIP in the address, taken out of it. */
export const takePostcode = (
  address: string,
): { readonly rest: string; readonly postcode: string } => {
  const ca = address.match(/\b([A-Za-z]\d[A-Za-z])\s?(\d[A-Za-z]\d)\b/);
  if (ca) {
    return {
      rest: address
        .replace(ca[0], "")
        .replace(/\s+,/g, ",")
        .replace(/\s{2,}/g, " ")
        .trim(),
      postcode: `${ca[1]} ${ca[2]}`.toUpperCase(),
    };
  }
  const us = address.match(/\b(\d{5})(-\d{4})?\s*$/);
  if (us && /\b[A-Z]{2}\s+\d{5}/.test(address)) {
    return { rest: address.slice(0, us.index).trim(), postcode: us[0].trim() };
  }
  return { rest: address.trim(), postcode: "" };
};

// ---- the page --------------------------------------------------------------------------

/** One entry of a page's "History of interactions". */
export interface HistoryEntry {
  /** From the "2026-05-20 - " it starts with; null when it has no date. */
  readonly on: string | null;
  readonly text: string;
}

/** What the sales team wrote on a company's page, by the template's headings. */
export interface CompanyPage {
  readonly background: ReadonlyArray<string>;
  readonly history: ReadonlyArray<HistoryEntry>;
  readonly actions: ReadonlyArray<string>;
  /** Text under no heading or another heading. */
  readonly other: ReadonlyArray<string>;
  /** Blocks the Notion API could not read (template buttons). */
  readonly unreadable: number;
}

/** The block's text and tick, read from the field named after its type. */
const contentOf = (raw: unknown, type: string) => {
  const field =
    typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[type] : undefined;
  const value = decodeBlockText(field);
  return value._tag === "Some"
    ? { text: plain(value.value.rich_text ?? []), checked: value.value.checked === true }
    : { text: "", checked: false };
};

const DATED = /^\s*(\d{4})-(\d{2})-(\d{2})\s*(?:[-–—:]\s*)?/;

/** A real calendar date in "2026-05-20" form, or null. */
const isoDate = (y: string, m: string, d: string) => {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
    ? `${y}-${m}-${d}`
    : null;
};

/** The template's headings, with or without a trailing "s". */
const sectionOf = (heading: string): "background" | "history" | "actions" | "other" => {
  const h = heading.trim().toLowerCase();
  if (h.startsWith("background")) return "background";
  if (h.startsWith("history of interaction")) return "history";
  if (h.startsWith("action item")) return "actions";
  return "other";
};

/**
 * Reads a page: lines under "Background info", "History of interactions" and "Action items".
 * A history line that starts with a date begins an entry; the lines after it, until the next
 * date, belong to it. Lines before the first date make an entry with no date. Nested blocks
 * are indented under their parent. Ticked action items are done and left out.
 */
export const readPage = (blocks: ReadonlyArray<unknown>): CompanyPage => {
  const background: Array<string> = [];
  const history: Array<{ on: string | null; lines: Array<string> }> = [];
  const actions: Array<string> = [];
  const other: Array<string> = [];
  let unreadable = 0;
  let section: ReturnType<typeof sectionOf> = "other";

  const visit = (list: ReadonlyArray<unknown>, depth: number) => {
    for (const raw of list) {
      const decoded = decodeBlock(raw);
      if (decoded._tag === "None") {
        unreadable++;
        continue;
      }
      const block = decoded.value;
      const { text, checked } = contentOf(raw, block.type);
      if (block.type.startsWith("heading_") && depth === 0) {
        const heading = text;
        section = sectionOf(heading);
        if (section === "other" && heading !== "") other.push(heading);
        continue;
      }
      if (block.type === "unsupported") {
        unreadable++;
        continue;
      }
      if (text !== "") {
        const line = `${"  ".repeat(depth)}${text}`;
        if (section === "background") background.push(line);
        else if (section === "actions") {
          if (!(block.type === "to_do" && checked)) actions.push(line);
        } else if (section === "history") {
          const dated = depth === 0 ? text.match(DATED) : null;
          const on = dated ? isoDate(dated[1]!, dated[2]!, dated[3]!) : null;
          if (dated && on) {
            const rest = text.slice(dated[0].length).trim();
            history.push({ on, lines: rest === "" ? [] : [rest] });
          } else if (history.length > 0) history.at(-1)!.lines.push(line);
          else history.push({ on: null, lines: [line] });
        } else other.push(line);
      }
      if (block.children) visit(block.children, depth + 1);
    }
  };
  visit(blocks, 0);

  return {
    background,
    history: history
      .map((h) => ({
        on: h.on,
        text: h.lines
          .join("\n")
          .replace(/[\s-]+$/, "")
          .trim(),
      }))
      .filter((h) => h.text !== "" || h.on !== null),
    actions,
    other,
    unreadable,
  };
};
