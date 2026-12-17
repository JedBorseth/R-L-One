-- The link to RL Packaging's QuickBooks Online company (docs/quickbooks.md). One row at most:
-- an admin connects it on Setup > QuickBooks, approving on Intuit's page.
--
-- The tokens are encrypted by the backend (AES-GCM, with a key derived from the Intuit app's
-- client secret), so a copy of the database alone can't reach the books. The access token
-- lasts an hour; the refresh token is renewed every day and Intuit drops it after 100 days
-- unused.
CREATE TABLE quickbooks_connection (
  id                        boolean PRIMARY KEY DEFAULT true CHECK (id),
  realm_id                  text NOT NULL,
  environment               text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  -- The company as last read from QuickBooks: name, country, home currency, multi-currency.
  company                   jsonb NOT NULL,
  access_token              text NOT NULL,
  access_token_expires_at   timestamptz NOT NULL,
  refresh_token             text NOT NULL,
  refresh_token_expires_at  timestamptz NOT NULL,
  connected_at              timestamptz NOT NULL DEFAULT now(),
  connected_by              text REFERENCES auth_user (id) ON DELETE SET NULL,
  last_used_at              timestamptz,
  -- Why the last renewal or call failed; cleared when one works.
  last_error                text,
  updated_at                timestamptz NOT NULL DEFAULT now()
);

-- A connection started on Setup > QuickBooks and not yet approved: Intuit hands `state` back
-- on the callback, which proves the answer is for an approval this admin asked for. The
-- callback must send Intuit the same redirect address, so it is kept too. Used once; any older
-- than 15 minutes is refused and cleared.
CREATE TABLE quickbooks_oauth_states (
  state         text PRIMARY KEY,
  redirect_uri  text NOT NULL,
  created_by    text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now()
);

SELECT track_live_changes();
