/**
 * Provinces and states, and telling whether two addresses are in the same one. Which tax code
 * a province takes is set on Setup > Tax by province; `taxPlaces` are the rows of that table
 * (docs/departures.md, "Tax codes come from a table by province").
 */

/** The Canadian provinces and territories by name, upper case. */
export const provinceCodes: Readonly<Record<string, string>> = {
  ALBERTA: "AB",
  "BRITISH COLUMBIA": "BC",
  MANITOBA: "MB",
  "NEW BRUNSWICK": "NB",
  "NEWFOUNDLAND AND LABRADOR": "NL",
  NEWFOUNDLAND: "NL",
  "NORTHWEST TERRITORIES": "NT",
  "NOVA SCOTIA": "NS",
  NUNAVUT: "NU",
  ONTARIO: "ON",
  "PRINCE EDWARD ISLAND": "PE",
  QUEBEC: "QC",
  SASKATCHEWAN: "SK",
  YUKON: "YT",
};

/** Other ways people write them, without dots. */
const provinceAliases: Readonly<Record<string, string>> = {
  ALTA: "AB",
  MAN: "MB",
  NF: "NL",
  NFLD: "NL",
  NWT: "NT",
  ONT: "ON",
  PEI: "PE",
  PQ: "QC",
  QUE: "QC",
  SASK: "SK",
  "YUKON TERRITORY": "YT",
};

/** The US states and DC by their two letters. None shares its letters with a Canadian province. */
const stateNames: Readonly<Record<string, string>> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  DC: "District of Columbia",
};

export const usStates: ReadonlySet<string> = new Set(Object.keys(stateNames));

const stateCodes: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(stateNames).map(([code, name]) => [name.toUpperCase(), code]),
);

const canadian = new Set(Object.values(provinceCodes));

const provinceNames: Readonly<Record<string, string>> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "the Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

/**
 * The two-letter code of a province or state however it was typed ("ON", "Ontario", "ont.",
 * "Québec", "Washington"); null when it is blank or not one we know.
 */
export const provinceCode = (text: string): string | null => {
  const word = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/\./g, "")
    .replace(/&/g, " AND ")
    .replace(/\s+/g, " ")
    .trim();
  if (canadian.has(word) || usStates.has(word)) return word;
  return provinceCodes[word] ?? provinceAliases[word] ?? stateCodes[word] ?? null;
};

/** The country a province or state is in, "CA" or "US"; null when blank or not one we know. */
export const countryOfRegion = (region: string): "CA" | "US" | null => {
  const code = provinceCode(region);
  return code === null ? null : canadian.has(code) ? "CA" : "US";
};

/**
 * Why an account's province or state cannot go with its country ("WA is a US state: the
 * country is US"); null when they agree, or either is blank or unknown. Addresses used to be
 * saved as Canadian whatever their state, which taxed a US customer as Canadian.
 */
export const regionCountryMismatch = (region: string, country: string): string | null => {
  const within = countryOfRegion(region);
  const given = country.trim().toUpperCase();
  if (within === null || given === "" || within === given) return null;
  const code = provinceCode(region)!;
  return within === "US"
    ? `${code} is a US state: the country is US`
    : `${code} is a Canadian province: the country is CA`;
};

/** Canada or the US (or not said yet): the countries whose provinces and states we know. */
export const knowsRegionsOf = (country: string): boolean =>
  ["", "CA", "US"].includes(country.trim().toUpperCase());

/** Every province and state to pick from, ours first, in the order people look for them. */
export const regionChoices: ReadonlyArray<{
  readonly code: string;
  readonly name: string;
  readonly country: "CA" | "US";
}> = [
  ...Object.entries(provinceNames).map(([code, name]) => ({
    code,
    name: name.replace(/^the /, ""),
    country: "CA" as const,
  })),
  ...Object.entries(stateNames).map(([code, name]) => ({ code, name, country: "US" as const })),
];

/** A province or state in full, so a mistyped one shows: "Alberta, Canada". Null when unknown. */
export const regionInFull = (text: string): string | null => {
  const code = provinceCode(text);
  const found = regionChoices.find((r) => r.code === code);
  return found ? `${found.name}, ${found.country === "CA" ? "Canada" : "United States"}` : null;
};

/**
 * What is wrong with an address's province or state as typed; null when nothing is. In Canada
 * and the US it has to be one there is, by name or by its two letters: "British Columbia" was
 * once saved as "BR", and "Alberta" as Alabama. Elsewhere we keep no list, only two letters.
 */
export const regionProblem = (region: string, country: string): string | null => {
  const text = region.trim();
  if (text === "") return null;
  if (!knowsRegionsOf(country)) return /^[A-Za-z]{2}$/.test(text) ? null : "Two letters, like MI";
  return provinceCode(text) === null
    ? `"${text}" isn't a province or state. Type its name or two letters, like ON`
    : null;
};

/** A province or state as it is saved: its two letters, however it was typed. */
export const regionToSave = (region: string, country: string): string =>
  (knowsRegionsOf(country) ? provinceCode(region) : null) ?? region.trim().toUpperCase();

/**
 * Says when a postcode is plainly the other country's: a Canadian one in a US state is how an
 * address meant for Alberta and typed "AL" shows itself. Null when it fits, or cannot be told.
 */
export const postcodeCountryDoubt = (region: string, postcode: string): string | null => {
  const within = countryOfRegion(region);
  const code = postcode.trim();
  if (within === "US" && /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/.test(code)) {
    return `${code} is a Canadian postcode, but ${regionInFull(region)} was picked.`;
  }
  if (within === "CA" && /^\d{5}(-\d{4})?$/.test(code)) {
    return `${code} is a US ZIP code, but ${regionInFull(region)} was picked.`;
  }
  return null;
};

/** The part of an address that decides its tax. */
export interface TaxPlace {
  readonly region: string;
  readonly country: string;
}

const placeOf = ({ region, country }: TaxPlace) => {
  const abroad = country.trim().toUpperCase();
  // We keep no list of the regions of other countries, so only the country is compared.
  if (abroad !== "" && abroad !== "CA" && abroad !== "US") return { country: abroad, region: null };
  const code = provinceCode(region);
  // With no province, "CA" may only be what the address started with. Nobody says US by accident.
  if (code === null) return abroad === "US" ? { country: abroad, region: null } : null;
  // Of CA and US the region decides: addresses are saved as Canadian unless someone says
  // otherwise, so a Washington address can carry "CA".
  return { country: canadian.has(code) ? "CA" : "US", region: code };
};

/**
 * Whether two addresses are in different provinces, states or countries. False when either
 * one's place cannot be told: there is nothing to warn about for certain. The database's
 * `tax_place` and `tax_for_place` work it out the same way.
 */
export const inDifferentProvinces = (a: TaxPlace, b: TaxPlace): boolean => {
  const [one, other] = [placeOf(a), placeOf(b)];
  if (one === null || other === null) return false;
  if (one.country !== other.country) return true;
  return one.region !== null && other.region !== null && one.region !== other.region;
};

/** A place's province for a sentence: "Ontario", "WA", or the country code ("MX") abroad. */
export const provinceLabel = (place: TaxPlace): string => {
  const at = placeOf(place);
  if (at === null) return place.region.trim();
  return at.region === null ? at.country : (provinceNames[at.region] ?? at.region);
};

/**
 * The rows of Setup > Tax by province, west to east then the territories: each Canadian
 * province, `US` for every state and `OTHER` for every other country. Keep in step with the
 * CHECK on `province_tax_codes`.
 */
export const taxPlaces = [
  "BC",
  "AB",
  "SK",
  "MB",
  "ON",
  "QC",
  "NB",
  "NS",
  "PE",
  "NL",
  "YT",
  "NT",
  "NU",
  "US",
  "OTHER",
] as const;
export type TaxPlaceKey = (typeof taxPlaces)[number];

/** The row an address is taxed by; null when its place cannot be told. */
export const taxPlaceOf = (place: TaxPlace): TaxPlaceKey | null => {
  const at = placeOf(place);
  if (at === null) return null;
  if (at.country !== "CA") return at.country === "US" ? "US" : "OTHER";
  return taxPlaces.find((row) => row === at.region) ?? null;
};

/** A row's name: "Ontario", "United States", "Other countries". */
export const taxPlaceName = (place: TaxPlaceKey): string =>
  place === "US"
    ? "United States"
    : place === "OTHER"
      ? "Other countries"
      : place === "NT"
        ? "Northwest Territories"
        : (provinceNames[place] ?? place);

/**
 * What can be wrong with the tax code goods to a place are charged at. The database's
 * `tax_code_problem` works it out:
 *
 * - `no_code`: there is none, so an invoice can't be issued.
 * - `no_rate`: the code has no rate, so an invoice can't be issued at it.
 * - `wrong_tax`: Setup > Tax by province has a code for the place that charges another tax.
 * - `no_place_code`: Setup has none for the place, so nothing says what is right there.
 * - `no_pst`: only the place's PST is left off, which is right for a PST-exempt customer.
 * - `retired`: the code is retired in Setup, and still charged.
 */
export const taxProblems = [
  "no_code",
  "no_rate",
  "wrong_tax",
  "no_place_code",
  "no_pst",
  "retired",
] as const;
export type TaxProblem = (typeof taxProblems)[number];

/**
 * Goods going to an address are not simply taxed at the customer's code: it is not in the
 * customer's billing province and has no tax code of its own, so the province's decides
 * (`taxForShipTo`).
 */
export const taxedByProvince = (
  customer: TaxPlace,
  address: TaxPlace & { readonly taxCode: string | null },
): boolean => address.taxCode === null && inDifferentProvinces(customer, address);
