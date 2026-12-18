-- Staff say ship, shipment and BOL, not despatch (docs/departures.md, "Ship, not despatch").
-- The stock movements RL One wrote for a shipment and for cancelling one named it
-- "Despatch 600123" and "Cancel despatch 600123"; they now say "BOL 600123" and
-- "Cancel BOL 600123", as new movements do. Only those exact app-written references change:
-- text staff typed is left alone. Running it again changes nothing.

UPDATE stock_movements
SET reference = 'BOL ' || substring(reference FROM '^Despatch ([0-9]+)$')
WHERE reference ~ '^Despatch [0-9]+$';

UPDATE stock_movements
SET reference = 'Cancel BOL ' || substring(reference FROM '^Cancel despatch ([0-9]+)$')
WHERE reference ~ '^Cancel despatch [0-9]+$';
