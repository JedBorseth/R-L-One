-- Customer list search (`CustomerRepo.page`) matches a customer's address as one line of text.
-- `array_to_string` and `concat_ws` are only STABLE in general (they format any type), so the
-- address could not be indexed and every search read the whole customers table. For text
-- columns their result never changes, so this wraps the same expression in an IMMUTABLE
-- function and indexes it; with `customers_search_trgm_idx` on code and name, every branch of
-- the search can now use a trigram index. Adds a function and an index; no data changes.

CREATE FUNCTION customer_address_text(
  address_lines text[], city text, region text, postcode text
) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT concat_ws(' ', array_to_string(address_lines, ' '), city, region, postcode) $$;

CREATE INDEX customers_address_trgm_idx
  ON customers USING gin (customer_address_text(address_lines, city, region, postcode) gin_trgm_ops)
  WITH (gin_pending_list_limit = 256);
