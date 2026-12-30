import { describe, expect, it } from "vitest";
import { formatBatchValue } from "../src/components/invoices/invoice-table.tsx";

const invoice = (total: number | null, currencyCode = "CAD", type = "invoice" as const) => ({
  type,
  total,
  currencyCode,
  exchangeRate: currencyCode === "CAD" ? null : 1.4,
});

describe("formatBatchValue", () => {
  it("totals each currency on its own, credit notes off their own currency", () => {
    expect(
      formatBatchValue([
        invoice(200, "USD"),
        invoice(500),
        { ...invoice(50, "USD"), type: "credit_note" },
        invoice(100),
      ]),
    ).toBe("$600.00 + $150.00 USD ($210.00 CAD)");
    expect(formatBatchValue([invoice(500), invoice(100)])).toBe("$600.00");
  });

  it("shows a dash when a total is hidden", () => {
    expect(formatBatchValue([invoice(500), invoice(null)])).toBe("—");
  });
});
