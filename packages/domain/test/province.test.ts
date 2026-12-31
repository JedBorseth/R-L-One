import { describe, expect, it } from "vitest";
import { type InvoiceTaxCheck, invoiceTaxWarning } from "../src/Invoice.ts";
import {
  inDifferentProvinces,
  postcodeCountryDoubt,
  provinceCode,
  provinceLabel,
  regionChoices,
  regionInFull,
  regionProblem,
  regionToSave,
  taxedByProvince,
  taxPlaceOf,
} from "../src/Province.ts";

const at = (region: string, country = "CA") => ({ region, country });

describe("provinces", () => {
  it("finds the Tax by province row an address is taxed by", () => {
    expect(taxPlaceOf(at("Québec"))).toBe("QC");
    // A US state decides, whatever country the address was saved with.
    expect(taxPlaceOf(at("WA"))).toBe("US");
    expect(taxPlaceOf(at("", "US"))).toBe("US");
    expect(taxPlaceOf(at("", "MX"))).toBe("OTHER");
    expect(taxPlaceOf(at(""))).toBeNull();
  });

  it("reads a province however it was typed", () => {
    for (const on of ["ON", "on", " Ontario ", "ont.", "Ont", "ONTARIO"]) {
      expect(provinceCode(on)).toBe("ON");
    }
    for (const qc of ["QC", "Québec", "quebec", "P.Q.", "Que."])
      expect(provinceCode(qc)).toBe("QC");
    for (const bc of ["B.C.", "bc", "British  Columbia"]) expect(provinceCode(bc)).toBe("BC");
    for (const nl of ["NL", "Nfld.", "Newfoundland & Labrador"])
      expect(provinceCode(nl)).toBe("NL");
    expect(provinceCode("P.E.I.")).toBe("PE");
    expect(provinceCode("wa")).toBe("WA");
  });

  it("knows no province in blank or unknown text", () => {
    for (const none of ["", "  ", ".", "O", "ZZ", "Zedland"]) expect(provinceCode(none)).toBeNull();
  });

  it("saves every province and state by its two letters, typed as its name or its letters", () => {
    expect(regionChoices).toHaveLength(13 + 51);
    for (const { code, name, country } of regionChoices) {
      for (const typed of [name, name.toLowerCase(), code, code.toLowerCase(), ` ${name} `]) {
        expect(regionToSave(typed, country)).toBe(code);
        expect(regionProblem(typed, country)).toBeNull();
      }
    }
    // The name cut to two letters is Alabama, Massachusetts and nowhere at all.
    expect(regionInFull("Alberta")).toBe("Alberta, Canada");
    expect(regionInFull("AL")).toBe("Alabama, United States");
    expect(regionProblem("BR", "CA")).toContain("isn't a province or state");
    // Abroad we keep no list: two letters, as typed.
    expect(regionToSave("mi", "IT")).toBe("MI");
    expect(regionProblem("Milano", "IT")).toBe("Two letters, like MI");
    expect(regionProblem("", "CA")).toBeNull();
  });

  it("doubts a state with a Canadian postcode, and a province with a ZIP code", () => {
    expect(postcodeCountryDoubt("AL", "T0Z 2B2")).toContain("Canadian postcode");
    expect(postcodeCountryDoubt("BC", "98000")).toContain("US ZIP code");
    for (const [region, postcode] of [
      ["AB", "T0Z 2B2"],
      ["WA", "98000"],
      ["", "T0Z 2B2"],
      ["AL", ""],
    ] as const) {
      expect(postcodeCountryDoubt(region, postcode)).toBeNull();
    }
  });

  it("compares provinces, not spellings", () => {
    expect(inDifferentProvinces(at("AB"), at("ON"))).toBe(true);
    expect(inDifferentProvinces(at("ON"), at("Ontario"))).toBe(false);
    expect(inDifferentProvinces(at("Ontario"), at("ont."))).toBe(false);
  });

  it("says nothing when either province is blank or unknown", () => {
    for (const none of ["", " ", "ZZ"]) {
      expect(inDifferentProvinces(at("AB"), at(none))).toBe(false);
      expect(inDifferentProvinces(at(none), at("AB"))).toBe(false);
    }
  });

  it("treats another country as another province", () => {
    // A US address is often saved with the country it starts with, CA: its state decides.
    expect(inDifferentProvinces(at("AB"), at("WA", "US"))).toBe(true);
    expect(inDifferentProvinces(at("AB"), at("WA", "CA"))).toBe(true);
    expect(inDifferentProvinces(at("WA", "US"), at("WA", "CA"))).toBe(false);
    // A country chosen with no state is still another country, but no state to compare.
    expect(inDifferentProvinces(at("AB"), at("", "US"))).toBe(true);
    expect(inDifferentProvinces(at("AB"), at("", "DE"))).toBe(true);
    expect(inDifferentProvinces(at("WA", "US"), at("", "US"))).toBe(false);
    // Baja California is BC too.
    expect(inDifferentProvinces(at("BC"), at("BC", "MX"))).toBe(true);
    expect(inDifferentProvinces(at("JA", "MX"), at("BC", "MX"))).toBe(false);
  });

  it("names a province in words", () => {
    expect(provinceLabel(at("ont."))).toBe("Ontario");
    expect(provinceLabel(at("WA", "US"))).toBe("WA");
    expect(provinceLabel(at("JA", "MX"))).toBe("MX");
  });

  it("taxes an address by its province until it has a tax code of its own", () => {
    expect(taxedByProvince(at("AB"), { ...at("ON"), taxCode: null })).toBe(true);
    expect(taxedByProvince(at("AB"), { ...at("ON"), taxCode: "ZZHST" })).toBe(false);
    expect(taxedByProvince(at("AB"), { ...at("AB"), taxCode: null })).toBe(false);
  });
});

describe("a pending invoice's tax warning", () => {
  const check = (fields: Partial<InvoiceTaxCheck> = {}): InvoiceTaxCheck => ({
    customer: at("AB"),
    customerTaxCode: "ZZGST",
    address: at("ON"),
    addressNumber: 1,
    addressTaxCode: null,
    ownTaxCode: false,
    addsPst: false,
    lineTaxCodes: ["ZZGST"],
    ...fields,
  });

  it("warns while lines take the customer's code", () => {
    expect(invoiceTaxWarning(check())).toBe("no_address_code");
    expect(invoiceTaxWarning(check({ lineTaxCodes: ["ZZHST", "ZZGST"] }))).toBe("no_address_code");
    // A line with no code takes the customer's when the invoice is issued.
    expect(invoiceTaxWarning(check({ lineTaxCodes: [null] }))).toBe("no_address_code");
  });

  it("asks about a PST that only the province's code charges, while lines are at it", () => {
    const added = { addressTaxCode: "ZZPST", addsPst: true };
    expect(invoiceTaxWarning(check({ ...added, lineTaxCodes: ["ZZPST"] }))).toBe("pst_added");
    expect(invoiceTaxWarning(check({ ...added, lineTaxCodes: ["ZZOTHER"] }))).toBeNull();
  });

  it("says nothing when there is nothing to check", () => {
    expect(invoiceTaxWarning(null)).toBeNull();
    expect(invoiceTaxWarning(check({ address: at("AB") }))).toBeNull();
    expect(invoiceTaxWarning(check({ address: at("") }))).toBeNull();
    // Staff gave every line another code.
    expect(invoiceTaxWarning(check({ lineTaxCodes: ["ZZHST"] }))).toBeNull();
  });

  it("warns of lines raised before the address had its own code", () => {
    expect(invoiceTaxWarning(check({ addressTaxCode: "ZZHST" }))).toBe("raised_at_customers_code");
    expect(
      invoiceTaxWarning(check({ addressTaxCode: "ZZHST", lineTaxCodes: ["ZZHST"] })),
    ).toBeNull();
    // Choosing the customer's own code for the address says it is right.
    expect(invoiceTaxWarning(check({ addressTaxCode: "ZZGST" }))).toBeNull();
  });
});
