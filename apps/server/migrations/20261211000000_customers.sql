CREATE TABLE customers (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{1,10}$'),
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
