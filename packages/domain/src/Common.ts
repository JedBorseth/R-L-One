import * as Schema from "effect/Schema";
import { STAFF_EMAIL_DOMAIN } from "./Auth.ts";

/**
 * Building blocks shared by every RPC group.
 *
 * Wire conventions:
 * - Calendar dates are ISO strings (`IsoDate`, "2026-12-11"); instants are `Schema.Date`.
 * - Money and quantities are JSON numbers. Postgres keeps them as `numeric`.
 * - Dimensions are integer sixteenths of an inch (`Sixteenths`): 18 5/16" = 293.
 * - Optional inputs use `Schema.optionalKey`; nullable outputs use `Schema.NullOr`.
 */

export const IsoDate = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  Schema.brand("IsoDate"),
);
export type IsoDate = typeof IsoDate.Type;

/**
 * "Today", document dates and due dates follow this calendar wherever the code runs (the database
 * sets the same zone; workers and CI run on UTC). To format a plant date or time use
 * `businessFormat`, never this name.
 */
export const BUSINESS_TIME_ZONE = "America/Vancouver";

/**
 * British Columbia stopped changing its clocks at 2 a.m. on 8 March 2026: 7 hours behind UTC all
 * year since.
 */
const CLOCKS_FIXED_AT = Date.UTC(2026, 2, 8, 10);

/** 7 hours behind UTC, under a name every browser and server has always known. */
const FIXED_ZONE = "Etc/GMT+7";

/**
 * `Intl.DateTimeFormat` in the plant's zone. A browser or server whose own time zone rules predate
 * the 2026 change still moves Vancouver back an hour every winter, so the rule since the change is
 * written here. `test/business-time.test.ts` in the server holds this to what the database says.
 */
export const businessFormat = (
  locale: string,
  options: Omit<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName"> = {},
) => {
  const before = new Intl.DateTimeFormat(locale, { ...options, timeZone: BUSINESS_TIME_ZONE });
  const since = new Intl.DateTimeFormat(locale, { ...options, timeZone: FIXED_ZONE });
  const pick = (at: Date | number) => (Number(at) < CLOCKS_FIXED_AT ? before : since);
  return {
    format: (at: Date | number): string => pick(at).format(at),
    formatToParts: (at: Date | number): Array<Intl.DateTimeFormatPart> =>
      pick(at).formatToParts(at),
  };
};

const wallClock = businessFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The plant's date and time of `at` as a `datetime-local` box holds it: "2026-12-31T14:48". */
export const plantMinute = (at: Date): string => {
  const parts = wallClock.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
};

/** The plant's calendar date of `at` (now by default), "YYYY-MM-DD". */
export const businessDate = (at: Date = new Date()): IsoDate =>
  plantMinute(at).slice(0, 10) as IsoDate;

/**
 * The instant typed in such a box, as the plant's time whatever zone the device is set to; null
 * when it is not a time.
 */
export const plantInstant = (typed: string): Date | null => {
  const minute = typed.slice(0, 16);
  const wall = Date.parse(`${minute}:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(minute) || Number.isNaN(wall)) return null;
  // Eight hours behind UTC only in the winters before the clocks stopped changing.
  const [summer, winter] = [7, 8].map((hours) => new Date(wall + hours * 3_600_000));
  return plantMinute(summer!) !== minute && plantMinute(winter!) === minute ? winter! : summer!;
};

/** When what is booked for a day gone by is put. */
export const plantNoon = (day: string): Date => {
  const at = plantInstant(`${day}T12:00`);
  if (at === null) throw new Error(`not a date: ${day}`);
  return at;
};

/** One plant day of a clock's time. */
export interface ClockDay {
  readonly day: IsoDate;
  readonly seconds: number;
  /** Its stop, or the last moment before midnight. */
  readonly until: Date;
}

/**
 * What a clock counted on each day at the plant, its pauses left out: one that ran from 9 p.m. to 2
 * a.m. counted three hours on the first day and two on the second. Oldest first; the day it stopped
 * is always last, and a day it only stood paused is left out. Each day is booked by itself, so
 * every report agrees.
 */
export const clockDays = (clock: {
  readonly startedAt: Date;
  readonly stoppedAt: Date;
  readonly pauses: ReadonlyArray<{ readonly startedAt: Date; readonly endedAt: Date | null }>;
}): readonly [ClockDay, ...Array<ClockDay>] => {
  const stop = clock.stoppedAt.getTime();
  const counted = (from: number, to: number) =>
    clock.pauses.reduce(
      (left, pause) =>
        left -
        Math.max(
          0,
          Math.min(to, pause.endedAt?.getTime() ?? stop) -
            Math.max(from, pause.startedAt.getTime()),
        ),
      to - from,
    ) / 1000;
  const days: Array<ClockDay> = [];
  let from = Math.min(clock.startedAt.getTime(), stop);
  let day = businessDate(new Date(from));
  const last = businessDate(clock.stoppedAt);
  while (day < last) {
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const tomorrow = next.toISOString().slice(0, 10) as IsoDate;
    const midnight = plantInstant(`${tomorrow}T00:00`)!.getTime();
    const seconds = counted(from, midnight);
    if (seconds > 0) days.push({ day, seconds, until: new Date(midnight - 1) });
    from = midnight;
    day = tomorrow;
  }
  const [first, ...rest] = [
    ...days,
    { day: last, seconds: Math.max(0, counted(from, stop)), until: clock.stoppedAt },
  ];
  return [first!, ...rest];
};

export const laterDate = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);

/**
 * MM/DD/YY, "2026-12-11" → "12/11/26", on every screen, document and message; a heading may spell
 * one out instead.
 */
export const dateText = (isoDate: string): string =>
  `${isoDate.slice(5, 7)}/${isoDate.slice(8, 10)}/${isoDate.slice(2, 4)}`;

/**
 * The most Postgres keeps in an `integer` and a `numeric(14, 2)` column: a number past them is
 * refused by name here, not by the database as an unexplained failure.
 */
const MAX_INT = 2_147_483_647;
const MAX_AMOUNT = 999_999_999_999;

export const NonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT),
);
/** Of an inch. */
export const Sixteenths = NonNegativeInt;
export const PositiveInt = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(MAX_INT),
);
/** May be a minus, as an `integer` column keeps it (a sort order). */
export const WholeNumber = Schema.Int.check(
  Schema.isBetween({ minimum: -MAX_INT, maximum: MAX_INT }),
);

/** For a column that holds less: `numeric(12, 2)` takes up to 9,999,999,999. */
export const NonNegativeUpTo = (max: number) =>
  Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(max));
export const NonNegative = NonNegativeUpTo(MAX_AMOUNT);
export const Positive = Schema.Number.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(MAX_AMOUNT),
);

/**
 * The most a box on a screen takes: past it the number can't be real (a barcode scanned into a
 * quantity, a held key). Far above anything the plant does: a big number somebody may mean is asked
 * about (`surprising`), never refused. Only for what is typed: a record read back is shown whatever
 * it holds. `test/limits.test.ts` checks that every number a save takes has a limit.
 */
export const LIMITS = {
  /** Pieces, sheets, pounds or feet (`MAX_JOB_QUANTITY`). */
  quantity: 10_000_000,
  /** Each, per 1,000 or per MSF. */
  price: 1_000_000,
  amount: 100_000_000,
  hours: 1_000,
  /** Of one setup or run. */
  minutes: 60_000,
  percent: 1_000,
  /** Extra sheets, in %: as many again as the job needs. */
  overs: 100,
  /** Canadian dollars to one of another currency. */
  exchangeRate: 1_000,
  /** Nothing a truck carries is longer than its trailer. */
  inches: 1_000,
  /** For a box or a sheet: 1,000 inches. */
  sixteenths: 16_000,
  /** For a machine: some are set to 9,999 inches for "any". */
  machineSixteenths: 160_000,
  /** Pounds, a loaded truck included. */
  weight: 1_000_000,
  /** People, colours, blades, straps, blanks out of a sheet. */
  few: 1_000,
  pallets: 10_000,
  /** Pieces or sheets an hour. */
  speed: 1_000_000,
} as const;
export type Limit = keyof typeof LIMITS;

const limitText = (kind: Limit) => LIMITS[kind].toLocaleString("en-CA");

/** For a number that already can't be a minus. */
export const atMost = (kind: Limit) =>
  Schema.isLessThanOrEqualTo(LIMITS[kind], { expected: `${limitText(kind)} or less` });

/** No further from 0 than `LIMITS` allows, for a number that may be a minus. */
export const within = (kind: Limit) =>
  Schema.isBetween(
    { minimum: -LIMITS[kind], maximum: LIMITS[kind] },
    { expected: `a number from -${limitText(kind)} to ${limitText(kind)}` },
  );

/**
 * A correction: no more on than a booking takes, and as much off as a wrong booking ever put on.
 */
export const correcting = (kind: Limit) =>
  Schema.isBetween(
    { minimum: -1_000_000_000, maximum: LIMITS[kind] },
    { expected: `${limitText(kind)} or less` },
  );

/** The longest name of a customer, a supplier or a place goods go to. */
export const MAX_NAME = 120;
/** A name as a save takes it. A record saved before the limit can still be opened. */
export const NewName = Schema.NonEmptyString.check(
  Schema.isMaxLength(MAX_NAME, { expected: `${MAX_NAME} characters or fewer` }),
);

/** Pieces, sheets or boxes as they are counted: whole, and no more than there can be. */
export const PieceCount = Schema.Number.check(
  Schema.isInt({ expected: "a whole number" }),
  Schema.isBetween(
    { minimum: 0, maximum: LIMITS.quantity },
    { expected: `a number from 0 to ${limitText("quantity")}` },
  ),
);

/** The largest number anywhere in a value, whichever way from 0; NaN when one isn't a number. */
const largestIn = (value: unknown): number => {
  if (typeof value === "number") return Math.abs(value);
  if (value === null || typeof value !== "object") return 0;
  return Math.max(0, ...Object.values(value).map(largestIn));
};

/**
 * A schema whose numbers are held to `kind` when saved. The record keeps its own schema, so one
 * saved before the limit can still be opened.
 */
export const limited = <S extends Schema.Top>(schema: S, kind: Limit): S["Rebuild"] =>
  schema.check(
    Schema.makeFilter((value: unknown) => largestIn(value) <= LIMITS[kind], {
      expected: `${limitText(kind)} or less`,
      limit: kind,
    }),
  );

/** `limited`, for the named fields of a patch. */
export const limitFields = <F extends Readonly<Record<string, Schema.Top>>>(
  fields: F,
  kinds: { readonly [K in Limit]?: ReadonlyArray<keyof F & string> },
): F => {
  const out: Record<string, Schema.Top> = { ...fields };
  for (const [kind, names] of Object.entries(kinds)) {
    for (const name of names ?? []) out[name] = limited(out[name] as Schema.Top, kind as Limit);
  }
  return out as F;
};

/** Kept in the record's history. */
export const UndoReason = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500));

/** Surrogate key of a database row. */
export const RowId = PositiveInt;

/**
 * Item flags on a list row, in the order the setup lists them; `listItemFlags` has names and
 * colours. Read in SQL with `item_flag_ids(spec_id, item_type)`.
 */
export const FlagIds = Schema.Array(RowId);

/** Of a customer or supplier. */
export const AccountCode = Schema.String.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/));

/** In one of the reference tables. */
export const Code = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9 _./-]{1,20}$/));

export const AddressLines = (max: number) =>
  Schema.Array(Schema.String).check(Schema.isMaxLength(max));

/** Two letters ("AB", "WA"); "" when not known. */
export const Region = Schema.String.check(Schema.isPattern(/^([A-Z]{2})?$/));

/** ISO 3166-1 alpha-2 ("CA", "US"). */
export const Country = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/));

/** Outputs. */
export const AddressPlace = {
  city: Schema.String,
  region: Region,
  country: Country,
};

/** Create and update inputs; omit to keep. */
export const AddressPlaceInput = {
  city: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Region),
  country: Schema.optionalKey(Country),
};

const staffEmailPattern = new RegExp(`^[a-z0-9._%+'-]+@${STAFF_EMAIL_DOMAIN.replace(".", "\\.")}$`);

export const StaffEmail = Schema.String.check(Schema.isPattern(staffEmailPattern));

/**
 * Lower case: a work email, or the address of someone outside the company an admin lets in
 * (docs/auth.md, "People outside the company").
 */
export const SignInEmail = Schema.String.check(
  Schema.isPattern(/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/),
).check(Schema.isMaxLength(254));

/** `limit` defaults to 100 and is capped at 500 by the server. */
export const Paging = {
  limit: Schema.optionalKey(PositiveInt),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
};

/**
 * What one person looks after (docs/sales.md, "Following orders"). An order's rep is its
 * customer's.
 */
export const FollowFilters = {
  /** A `rep` code. */
  repCode: Schema.optionalKey(Code),
  /**
   * Those of the rep the signed-in user is linked to on Setup › Users and roles; nothing for
   * someone linked to none.
   */
  myCustomers: Schema.optionalKey(Schema.Boolean),
  /** Rows whose order (or job) the signed-in user watches. */
  starredOnly: Schema.optionalKey(Schema.Boolean),
};

/**
 * Opaque, as the server's `next` gave it: a keyset where the list's order allows, else an offset.
 */
export const PageCursor = Schema.String.check(Schema.isMaxLength(2000));
export type PageCursor = typeof PageCursor.Type;

export const MAX_PAGE_SIZE = 500;

/**
 * For the `page*` RPCs, which page a list with no cap. `after` is the `next` of the previous page;
 * `limit` is 100 by default.
 */
export const PageRequest = {
  after: Schema.optionalKey(PageCursor),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PAGE_SIZE))),
};

/** `next` is null on the last page. */
export const ListPage = <Row extends Schema.Top>(row: Row) =>
  Schema.Struct({ rows: Schema.Array(row), next: Schema.NullOr(PageCursor) });

/** The order a paged list is sorted in: one of the columns it can sort by, and the way. */
export const ListSort = <const By extends ReadonlyArray<string>>(by: By) =>
  Schema.Struct({ by: Schema.Literals(by), desc: Schema.Boolean });

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  entity: Schema.String,
  key: Schema.String,
}) {}

export class UnknownReference extends Schema.TaggedError<UnknownReference>()("UnknownReference", {
  field: Schema.String,
  value: Schema.String,
}) {}

/** In a state that does not allow the change. */
export class InvalidState extends Schema.TaggedError<InvalidState>()("InvalidState", {
  entity: Schema.String,
  key: Schema.String,
  message: Schema.String,
}) {}

/**
 * What the form showed, when it was opened, of the fields it now saves. The save is refused
 * (`InvalidState`) when any has changed since, so the last of two people editing one record never
 * wipes what the other saved. A field already holding what is being saved is not a clash. Left out,
 * the save goes through.
 */
export const Opened = {
  opened: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
};

export class ValidationFailed extends Schema.TaggedError<ValidationFailed>()("ValidationFailed", {
  message: Schema.String,
}) {}

export class AlreadyExists extends Schema.TaggedError<AlreadyExists>()("AlreadyExists", {
  entity: Schema.String,
  key: Schema.String,
}) {}

export class InsufficientStock extends Schema.TaggedError<InsufficientStock>()(
  "InsufficientStock",
  {
    partNo: Schema.String,
    requested: Schema.Number,
    available: Schema.Number,
  },
) {}

export class PrintedAddress extends Schema.Class<PrintedAddress>("PrintedAddress")({
  name: Schema.String,
  lines: Schema.Array(Schema.String),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  /** Who to ask for there, on a trip's stops. */
  contactName: Schema.optionalKey(Schema.String),
}) {}
