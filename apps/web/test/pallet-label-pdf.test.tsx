import { expect, it } from "vitest";
import {
  loadTagsPdfFile,
  palletLabelsPdfFile,
} from "@/components/production/pdf/production-pdf-files";
import { labelPallets, labelSheet } from "../scripts/pdf/production-fixtures.ts";
import { pageTexts, setUpPdfTests, textOf } from "./support/pdf.ts";

setUpPdfTests({ extraBold: true });

/** 13.625 × 11.375 × 8.3125. */
const LONG_SIZE = { length16ths: 218, width16ths: 182, depth16ths: 133 };

it("prints a long size and customer ref in full, with no dash of its own", async () => {
  const sheet = { ...labelSheet, ...LONG_SIZE, customerRef: "23-004418 - ZZWIDE" };
  const pallets = labelPallets.slice(0, 1);
  const file = await palletLabelsPdfFile(sheet, { pallets, all: pallets, copies: 1 }, {});
  const text = await textOf(file);
  expect(text).toContain("23-004418 - ZZWIDE");
  expect(text).toContain("8.3125");
  expect(text).not.toMatch(/8\.3125\S?-/);
});

it("prints a load tag's size with no dash where the inches end", async () => {
  // Little else on the tag, so the size prints large and fills its line.
  const sheet = {
    ...labelSheet,
    woNo: null,
    orderNo: null,
    lineNo: null,
    customerPo: "",
    customerRef: "",
    partNo: "ZZ201C",
    description: "201C 13.625 x 11.375 x 8.3125",
    ...LONG_SIZE,
    bundled: false,
    bundleQty: 0,
    deliveryAddress: null,
  };
  const file = await loadTagsPdfFile([{ pallet: labelPallets[0]!, index: 1, count: 1, sheet }], {});
  const text = await textOf(file);
  expect(text).toMatch(/8\.3125″\s+346/);
  expect(text).not.toMatch(/8\.3125\S?-/);
});

it("says the pallet's number, on a blind label too, still one page each", async () => {
  const pallets = labelPallets;
  const sheet = { ...labelSheet, customerPo: "ZZ-PO-2027-000418-REV-B" };
  for (const blind of [false, true]) {
    const file = await palletLabelsPdfFile(sheet, { pallets, all: pallets, copies: 1 }, { blind });
    const pages = await pageTexts(file);
    expect(pages).toHaveLength(pallets.length);
    pallets.forEach((p, i) => {
      expect(pages[i]).toMatch(new RegExp(`Pallet no\\.\\s+${p.palletId}\\b`, "i"));
    });
  }
});
