import { createRequire } from "node:module";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, expect, it, vi } from "vitest";
import { registerExtraBold } from "@/components/pdf/kit/extrabold";
import {
  loadTagsPdfFile,
  palletLabelsPdfFile,
} from "@/components/production/pdf/production-pdf-files";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { labelPallets, labelSheet } from "../scripts/pdf/production-fixtures.ts";

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  registerNodePdfFonts();
  registerExtraBold((file) => createRequire(import.meta.url).resolve(file));
});

it("prints a long size and customer ref in full, with no dash of its own", async () => {
  const sheet = {
    ...labelSheet,
    customerRef: "23-004418 - ZZWIDE",
    length16ths: 218,
    width16ths: 182,
    depth16ths: 133,
  };
  const pallets = labelPallets.slice(0, 1);
  const file = await palletLabelsPdfFile(sheet, { pallets, all: pallets, copies: 1 }, {});
  const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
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
    length16ths: 218,
    width16ths: 182,
    depth16ths: 133,
    bundled: false,
    bundleQty: 0,
    deliveryAddress: null,
  };
  const file = await loadTagsPdfFile([{ pallet: labelPallets[0]!, index: 1, count: 1, sheet }], {});
  const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  expect(text).toMatch(/8\.3125″\s+346/);
  expect(text).not.toMatch(/8\.3125\S?-/);
});

it("carries the pallet's number and its barcode, on a blind label too, still one page each", async () => {
  const pallets = labelPallets.map((p) => ({ ...p, barcode: String(p.palletId) }));
  const sheet = { ...labelSheet, customerPo: "ZZ-PO-2027-000418-REV-B" };
  for (const blind of [false, true]) {
    const file = await palletLabelsPdfFile(sheet, { pallets, all: pallets, copies: 1 }, { blind });
    const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
    expect(pdf.numPages).toBe(pallets.length);
    const { text } = await extractText(pdf, { mergePages: false });
    pallets.forEach((p, i) => {
      expect(text[i]).toContain(`Pallet no. ${p.palletId}`);
    });
  }
});
