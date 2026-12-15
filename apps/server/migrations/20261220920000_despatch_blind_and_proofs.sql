-- Blind despatch notes and signed proof of delivery (go-live questionnaire D6, D7).

-- A blind despatch note prints without RL Packaging's name, logo or address, for goods
-- shipped on a customer's behalf. Existing despatches print as before.
ALTER TABLE despatch_notes ADD COLUMN blind boolean NOT NULL DEFAULT false;

-- The signed proof of delivery for a despatch: one scan or photo, replaced by a new upload.
-- Kept in Postgres (no object storage is set up yet), so the size is capped; the content
-- column is fetched only when someone opens the file.
CREATE TABLE despatch_proofs (
  despatch_no   integer PRIMARY KEY REFERENCES despatch_notes (despatch_no),
  file_name     text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  content_type  text NOT NULL
    CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes    integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  content       bytea NOT NULL,
  uploaded_by   text REFERENCES auth_user (id),
  uploaded_at   timestamptz NOT NULL DEFAULT now()
);

-- PDFs and photos are already compressed: store them out of line without trying again.
ALTER TABLE despatch_proofs ALTER COLUMN content SET STORAGE EXTERNAL;
