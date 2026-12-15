-- Spec editor parity with OrderlineBOX PCKt001 (docs/functional/01-sales-estimating.md 2.7,
-- 2.8): hand holes and the packing fields on a spec version, an additional charge's amount
-- per quantity break (PCKt001dcp), and a kit's bought-in part costed per break the way
-- rl-erp's kitted quotes cost one (minimum order quantity, overs and a one-time set-up).

ALTER TABLE spec_versions
  ADD COLUMN hand_holes text NOT NULL DEFAULT 'none'
    CHECK (hand_holes IN ('none', 'full_cut', 'cut_and_creased', 'slits')),
  -- 0 means the spec does not say.
  ADD COLUMN labels_per_pallet integer NOT NULL DEFAULT 0 CHECK (labels_per_pallet >= 0),
  ADD COLUMN straps integer NOT NULL DEFAULT 0 CHECK (straps >= 0),
  ADD COLUMN max_pallet_height_16ths integer NOT NULL DEFAULT 0
    CHECK (max_pallet_height_16ths >= 0),
  ADD COLUMN overhang boolean NOT NULL DEFAULT false,
  ADD COLUMN shrink_wrap boolean NOT NULL DEFAULT false,
  ADD COLUMN shroud text NOT NULL DEFAULT 'none'
    CHECK (shroud IN ('none', 'base', 'top', 'both')),
  -- The quantity per pallet is the customer's and must not change ("Fix Pallet Qty").
  ADD COLUMN pallet_qty_fixed boolean NOT NULL DEFAULT false;

-- [{"quantity": 1000, "amount": 150}]: the charge at a quantity break and above, until the
-- next one; below the first, `price`.
ALTER TABLE spec_charges
  ADD COLUMN amounts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(amounts) = 'array');

-- A bought-in part's cost for n kits: max(moq, ceil(need x (1 + overs %))) x unit cost +
-- set-up, as rl-erp's kit template costs one (legacy/js/templates/kit.js).
ALTER TABLE spec_components
  ADD COLUMN moq numeric(14, 3) NOT NULL DEFAULT 0 CHECK (moq >= 0),
  ADD COLUMN overs_pct numeric(7, 3) NOT NULL DEFAULT 0 CHECK (overs_pct >= 0),
  ADD COLUMN setup_cost numeric(14, 4) NOT NULL DEFAULT 0 CHECK (setup_cost >= 0);
