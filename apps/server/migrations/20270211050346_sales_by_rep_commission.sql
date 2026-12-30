-- Sales by rep: a charge on an invoice whose description has one of these words earns no
-- commission. Setup > Document numbers edits the list; a rep's percentage is on its rep code
-- (`commissionPct`, blank = no commission figure).
ALTER TABLE system_parameters
  ADD COLUMN commission_excluded_words text[] NOT NULL DEFAULT ARRAY[
    'tooling', 'tool', 'die', 'plate',
    'freight', 'delivery', 'shipping', 'courier', 'carriage',
    'pallet', 'skid'
  ];
