/**
 * Which tax code a province takes is set on Setup > Tax by province; `taxPlaces` are the rows of
 * that table (docs/departures.md, "Tax codes come from a table by province").
 */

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

const withoutThe = (name: string) => name.replace(/^the /, "");

const codesByName = (names: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(names).map(([code, name]) => [withoutThe(name).toUpperCase(), code]),
  );

/** By name, upper case. */
export const provinceCodes: Readonly<Record<string, string>> = {
  ...codesByName(provinceNames),
  NEWFOUNDLAND: "NL",
};

/** Without dots. */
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

/** None shares its letters with a Canadian province. */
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

const stateCodes: Readonly<Record<string, string>> = codesByName(stateNames);

const canadian = new Set(Object.values(provinceCodes));

/**
 * However it was typed ("ON", "Ontario", "ont.", "Québec", "Washington"); null when it is blank or
 * not one we know.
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

/** Null when blank or not one we know. */
export const countryOfRegion = (region: string): "CA" | "US" | null => {
  const code = provinceCode(region);
  return code === null ? null : canadian.has(code) ? "CA" : "US";
};

/**
 * Null when they agree, or either is blank or unknown. Addresses used to be saved as Canadian
 * whatever their state, which taxed a US customer as Canadian.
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

/** Canada, the US, or not said yet. */
export const knowsRegionsOf = (country: string): boolean =>
  ["", "CA", "US"].includes(country.trim().toUpperCase());

/** Ours first, in the order people look for them. */
export const regionChoices: ReadonlyArray<{
  readonly code: string;
  readonly name: string;
  readonly country: "CA" | "US";
}> = [
  ...Object.entries(provinceNames).map(([code, name]) => ({
    code,
    name: withoutThe(name),
    country: "CA" as const,
  })),
  ...Object.entries(stateNames).map(([code, name]) => ({ code, name, country: "US" as const })),
];

/** "Alberta, Canada", so a mistyped one shows. Null when unknown. */
export const regionInFull = (text: string): string | null => {
  const code = provinceCode(text);
  const found = regionChoices.find((r) => r.code === code);
  return found ? `${found.name}, ${found.country === "CA" ? "Canada" : "United States"}` : null;
};

/**
 * Null when nothing is wrong. In Canada and the US it has to be one there is: "British Columbia"
 * was once saved as "BR", and "Alberta" as Alabama. Elsewhere we keep no list, only two letters.
 */
export const regionProblem = (region: string, country: string): string | null => {
  const text = region.trim();
  if (text === "") return null;
  if (!knowsRegionsOf(country)) return /^[A-Za-z]{2}$/.test(text) ? null : "Two letters, like MI";
  return provinceCode(text) === null
    ? `"${text}" isn't a province or state. Type its name or two letters, like ON`
    : null;
};

/** Its two letters, however it was typed. */
export const regionToSave = (region: string, country: string): string =>
  (knowsRegionsOf(country) ? provinceCode(region) : null) ?? region.trim().toUpperCase();

/**
 * A Canadian postcode in a US state is how an address meant for Alberta and typed "AL" shows
 * itself. Null when it fits, or cannot be told.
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

/** What decides an address's tax. */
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
  // Addresses are saved as Canadian unless someone says otherwise, so a Washington address can
  // carry "CA": of the two the region decides.
  return { country: canadian.has(code) ? "CA" : "US", region: code };
};

/**
 * False when either one's place cannot be told. The database's `tax_place` and `tax_for_place` work
 * it out the same way.
 */
export const inDifferentProvinces = (a: TaxPlace, b: TaxPlace): boolean => {
  const [one, other] = [placeOf(a), placeOf(b)];
  if (one === null || other === null) return false;
  if (one.country !== other.country) return true;
  return one.region !== null && other.region !== null && one.region !== other.region;
};

/** For a sentence: "Ontario", "WA", or the country code ("MX") abroad. */
export const provinceLabel = (place: TaxPlace): string => {
  const at = placeOf(place);
  if (at === null) return place.region.trim();
  return at.region === null ? at.country : (provinceNames[at.region] ?? at.region);
};

/**
 * The rows of Setup > Tax by province, west to east then the territories; `US` for every state and
 * `OTHER` for every other country. Keep in step with the CHECK on `province_tax_codes`.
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

export const taxPlaceName = (place: TaxPlaceKey): string =>
  place === "US"
    ? "United States"
    : place === "OTHER"
      ? "Other countries"
      : place === "NT"
        ? "Northwest Territories"
        : (provinceNames[place] ?? place);

/**
 * The database's `tax_code_problem` works these out. `no_code` and `no_rate`: an invoice can't be
 * issued. `wrong_tax`: Setup > Tax by province has a code for the place that charges another tax.
 * `no_place_code`: Setup has none for the place. `no_pst`: only the place's PST is left off, which
 * is right for a PST-exempt customer. `retired`: retired in Setup, and still charged.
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
 * The address is not in the customer's billing province and has no tax code of its own, so the
 * province's decides (`taxForShipTo`).
 */
export const taxedByProvince = (
  customer: TaxPlace,
  address: TaxPlace & { readonly taxCode: string | null },
): boolean => address.taxCode === null && inDifferentProvinces(customer, address);
