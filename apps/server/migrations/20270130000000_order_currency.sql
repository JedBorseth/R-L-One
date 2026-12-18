-- Customers on US dollars are ordered and invoiced in US dollars (docs/quote-to-invoice-gaps.md,
-- 6.3; docs/sales.md, "Orders in US dollars"). A sales order is in its customer's currency,
-- fixed when the order is entered, with the rate its Canadian dollar prices were converted at:
-- the US$ selling divisor (quoting settings `usdSell`) of that day. Its lines, charges and
-- pallet prices are in that currency, and the invoices raised from it carry both.

-- Canadian dollars per one unit of the document's currency; null on a Canadian dollar
-- document, and on one in another currency entered before this change (its prices were
-- taken as they stood, never converted).
ALTER TABLE sales_orders
  ADD COLUMN currency_code text NOT NULL DEFAULT 'CAD',
  ADD COLUMN currency_k text GENERATED ALWAYS AS ('currency') STORED,
  ADD COLUMN exchange_rate numeric(12, 6) CHECK (exchange_rate > 0),
  ADD FOREIGN KEY (currency_k, currency_code) REFERENCES reference_codes (kind, code);

ALTER TABLE invoices
  ADD COLUMN exchange_rate numeric(12, 6) CHECK (exchange_rate > 0);

-- Orders already entered keep the currency their invoices were raised in: the customer's.
-- No price changes; the rate stays unknown (null).
UPDATE sales_orders so SET currency_code = c.currency_code
FROM customers c
WHERE c.code = so.customer_code AND c.currency_code <> 'CAD';
