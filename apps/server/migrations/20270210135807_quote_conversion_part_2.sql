-- Whether a new order's jobs are sent for a board decision (Board decisions) unless whoever
-- enters or converts the order says otherwise. Off, as it was: nothing is sent until ticked.
ALTER TABLE system_parameters
  ADD COLUMN send_for_board_decision boolean NOT NULL DEFAULT false;

-- An item made from a quote now keeps what the quote was costed from. Those converted before
-- get theirs from their quote: every version made here that has no costing of its own and still
-- carries exactly the quote's quantities (one whose breaks were changed is no longer that
-- quote). A quote priced by total square feet is left out, as its inputs hold no quantities.
INSERT INTO spec_costings (spec_version_id, quote_type, inputs, costed_at, costed_by)
SELECT v.id, q.quote_type, q.inputs, coalesce(q.decided_at, q.updated_at), q.updated_by
FROM quotes q
JOIN spec_versions v ON v.spec_id = q.spec_id AND NOT v.bought_in
WHERE q.inputs <> '{}'::jsonb
  AND coalesce(q.inputs -> 'columns' ->> 'mode', 'qty') = 'qty'
  AND EXISTS (SELECT 1 FROM quote_breaks b WHERE b.quote_id = q.id)
  AND (SELECT array_agg(round(b.quantity)::bigint ORDER BY b.quantity)
       FROM quote_breaks b WHERE b.quote_id = q.id)
    = (SELECT array_agg(sb.quantity::bigint ORDER BY sb.quantity)
       FROM spec_qty_breaks sb WHERE sb.spec_version_id = v.id)
  -- Two quotes can name one item (converted again onto it): the later one costed it.
  AND q.id = (SELECT max(q2.id) FROM quotes q2 WHERE q2.spec_id = q.spec_id)
ON CONFLICT (spec_version_id) DO NOTHING;
