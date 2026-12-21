-- Item flags (Trello card 70; Setup > Item flags): coloured markers for the kind of product an
-- item is, shown next to items, order lines and jobs wherever they are listed. Each flag has a
-- name and a colour from a fixed palette; flags may share a colour. A quote sheet type gives
-- its items flags, and an item can carry extra flags of its own.

CREATE TABLE item_flags (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 30),
  colour      text NOT NULL CHECK (colour IN ('yellow', 'orange', 'red', 'pink', 'purple',
                                              'blue', 'sky', 'teal', 'green', 'lime', 'brown',
                                              'grey')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX item_flags_name_idx ON item_flags (lower(name));

-- The flags a quote sheet type (QuoteTypeId: slotted, pad, tray, ...) gives its items.
CREATE TABLE item_type_flags (
  item_type  text NOT NULL,
  flag_id    integer NOT NULL REFERENCES item_flags (id) ON DELETE CASCADE,
  PRIMARY KEY (item_type, flag_id)
);
CREATE INDEX item_type_flags_flag_idx ON item_type_flags (flag_id);

-- Flags given to one item beyond its type's.
CREATE TABLE spec_flags (
  spec_id  integer NOT NULL REFERENCES specs (id) ON DELETE CASCADE,
  flag_id  integer NOT NULL REFERENCES item_flags (id) ON DELETE CASCADE,
  PRIMARY KEY (spec_id, flag_id)
);
CREATE INDEX spec_flags_flag_idx ON spec_flags (flag_id);

-- The quote sheet type an item is taken as: the type its latest costed version was costed as,
-- else the type of its latest quote, else the one its style's FEFCO layout is costed as
-- (`quoteTypeOfLayout`). Null when nothing says.
CREATE FUNCTION spec_item_type(p_spec_id integer) RETURNS text
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(
      (SELECT c.quote_type
         FROM spec_versions v JOIN spec_costings c ON c.spec_version_id = v.id
        WHERE v.spec_id = p_spec_id
        ORDER BY v.version_no DESC LIMIT 1),
      (SELECT q.quote_type FROM quotes q
        WHERE q.spec_id = p_spec_id
        ORDER BY q.quote_no DESC LIMIT 1),
      (SELECT CASE
                WHEN st.dims_mode = 'manual' THEN NULL
                WHEN st.blank_layout IN ('rsc', 'hsc', 'fol', 'sleeve') THEN 'slotted'
                WHEN st.blank_layout = 'tray' THEN 'tray'
                WHEN st.blank_layout = 'wrap' THEN 'wrap'
                WHEN st.blank_layout = 'pad' THEN 'pad'
                WHEN st.blank_layout = 'die_cut' THEN 'diecut'
              END
         FROM specs s
         JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
         JOIN styles st ON st.id = v.style_id
        WHERE s.id = p_spec_id)
    )
  $$;

-- The flags on an item (its type's and its own), or on a quote when the type is given, in the
-- order the setup lists them.
CREATE FUNCTION item_flag_ids(p_spec_id integer, p_item_type text DEFAULT NULL)
  RETURNS integer[]
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(array_agg(f.id ORDER BY f.id), '{}')
      FROM item_flags f
     WHERE f.id IN (
             SELECT t.flag_id FROM item_type_flags t
              WHERE t.item_type = coalesce(p_item_type, spec_item_type(p_spec_id))
             UNION
             SELECT sf.flag_id FROM spec_flags sf WHERE sf.spec_id = p_spec_id)
  $$;

-- The labels the shop's Trello boards use, on the quote sheet types they stand for.
INSERT INTO item_flags (name, colour) VALUES
  ('Box', 'yellow'),
  ('Pad', 'pink'),
  ('Die Cut', 'green'),
  ('Partition', 'blue'),
  ('Laminated', 'purple'),
  ('Printed', 'sky');

INSERT INTO item_type_flags (item_type, flag_id)
SELECT t.item_type, f.id
  FROM (VALUES ('slotted', 'Box'), ('tray', 'Box'), ('wrap', 'Box'), ('specialty', 'Box'),
               ('pad', 'Pad'), ('diecut', 'Die Cut'), ('partition', 'Partition'),
               ('lamination', 'Laminated'), ('custom_lamination', 'Laminated'))
       AS t (item_type, flag_name)
  JOIN item_flags f ON f.name = t.flag_name;

SELECT track_live_changes();
