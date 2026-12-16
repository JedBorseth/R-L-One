-- Better Auth as the OAuth server for the MCP endpoint (docs/mcp.md): the tables of its
-- `jwt` and `@better-auth/oauth-provider` plugins, as `better-auth/db/migration` generates
-- them for the options in apps/web/src/server/auth-options.ts. Change both together.
--
-- Claude registers itself as a client, a member of staff approves it (consent), and it gets
-- short-lived JWT access tokens for /mcp and a refresh token. Tokens and client secrets are
-- stored hashed; the signing keys' private halves are encrypted with BETTER_AUTH_SECRET.

-- The keys that sign access tokens.
CREATE TABLE auth_jwks (
  id           text PRIMARY KEY,
  public_key   text NOT NULL,
  private_key  text NOT NULL,
  created_at   timestamptz NOT NULL,
  expires_at   timestamptz,
  alg          text,
  crv          text
);

-- Registered OAuth clients (Claude registers one per connector).
CREATE TABLE auth_oauth_client (
  id                                   text PRIMARY KEY,
  client_id                            text NOT NULL UNIQUE,
  client_secret                        text,
  client_discovery_id                  text,
  disabled                             boolean,
  skip_consent                         boolean,
  enable_end_session                   boolean,
  subject_type                         text,
  scopes                               jsonb,
  client_credentials_scopes            jsonb,
  user_id                              text REFERENCES auth_user (id) ON DELETE CASCADE,
  created_at                           timestamptz,
  updated_at                           timestamptz,
  name                                 text,
  uri                                  text,
  icon                                 text,
  contacts                             jsonb,
  tos                                  text,
  policy                               text,
  software_id                          text,
  software_version                     text,
  software_statement                   text,
  redirect_uris                        jsonb NOT NULL,
  post_logout_redirect_uris            jsonb,
  backchannel_logout_uri               text,
  backchannel_logout_session_required  boolean,
  token_endpoint_auth_method           text,
  application_type                     text,
  jwks                                 text,
  jwks_uri                             text,
  grant_types                          jsonb,
  response_types                       jsonb,
  require_pkce                         boolean,
  dpop_bound_access_tokens             boolean,
  reference_id                         text,
  metadata                             jsonb
);
CREATE INDEX auth_oauth_client_user_id_idx ON auth_oauth_client (user_id);

-- What tokens are issued for: the MCP endpoint, seeded by Better Auth on start.
CREATE TABLE auth_oauth_resource (
  id                                 text PRIMARY KEY,
  identifier                         text NOT NULL UNIQUE,
  name                               text NOT NULL,
  access_token_ttl                   integer,
  refresh_token_ttl                  integer,
  signing_algorithm                  text,
  signing_key_id                     text,
  allowed_scopes                     jsonb,
  custom_claims                      jsonb,
  dpop_bound_access_tokens_required  boolean,
  disabled                           boolean,
  created_at                         timestamptz,
  updated_at                         timestamptz,
  policy_version                     integer,
  metadata                           jsonb
);

-- Which resources each client may ask for.
CREATE TABLE auth_oauth_client_resource (
  id           text PRIMARY KEY,
  client_id    text NOT NULL REFERENCES auth_oauth_client (client_id) ON DELETE CASCADE,
  resource_id  text NOT NULL REFERENCES auth_oauth_resource (identifier) ON DELETE CASCADE,
  metadata     jsonb,
  created_at   timestamptz
);
CREATE INDEX auth_oauth_client_resource_client_id_idx ON auth_oauth_client_resource (client_id);
CREATE INDEX auth_oauth_client_resource_resource_id_idx
  ON auth_oauth_client_resource (resource_id);
CREATE UNIQUE INDEX auth_oauth_client_resource_client_id_resource_id_uidx
  ON auth_oauth_client_resource (client_id, resource_id);

CREATE TABLE auth_oauth_refresh_token (
  id                          text PRIMARY KEY,
  token                       text NOT NULL UNIQUE,
  client_id                   text NOT NULL REFERENCES auth_oauth_client (client_id) ON DELETE CASCADE,
  session_id                  text REFERENCES auth_session (id) ON DELETE SET NULL,
  user_id                     text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  reference_id                text,
  authorization_code_id       text,
  resources                   jsonb,
  requested_user_info_claims  jsonb,
  expires_at                  timestamptz NOT NULL,
  created_at                  timestamptz NOT NULL,
  revoked                     timestamptz,
  rotated_at                  timestamptz,
  rotation_replay_response    text,
  rotation_replay_expires_at  timestamptz,
  auth_time                   timestamptz,
  confirmation                jsonb,
  scopes                      jsonb NOT NULL
);
CREATE INDEX auth_oauth_refresh_token_client_id_idx ON auth_oauth_refresh_token (client_id);
CREATE INDEX auth_oauth_refresh_token_session_id_idx ON auth_oauth_refresh_token (session_id);
CREATE INDEX auth_oauth_refresh_token_user_id_idx ON auth_oauth_refresh_token (user_id);
CREATE INDEX auth_oauth_refresh_token_authorization_code_id_idx
  ON auth_oauth_refresh_token (authorization_code_id);

-- Opaque access tokens only (a client that names no resource); JWT ones aren't stored.
CREATE TABLE auth_oauth_access_token (
  id                          text PRIMARY KEY,
  token                       text NOT NULL UNIQUE,
  client_id                   text NOT NULL REFERENCES auth_oauth_client (client_id) ON DELETE CASCADE,
  session_id                  text REFERENCES auth_session (id) ON DELETE SET NULL,
  user_id                     text REFERENCES auth_user (id) ON DELETE CASCADE,
  reference_id                text,
  authorization_code_id       text,
  resources                   jsonb,
  requested_user_info_claims  jsonb,
  refresh_id                  text REFERENCES auth_oauth_refresh_token (id) ON DELETE CASCADE,
  expires_at                  timestamptz NOT NULL,
  created_at                  timestamptz NOT NULL,
  revoked                     timestamptz,
  confirmation                jsonb,
  scopes                      jsonb NOT NULL
);
CREATE INDEX auth_oauth_access_token_client_id_idx ON auth_oauth_access_token (client_id);
CREATE INDEX auth_oauth_access_token_session_id_idx ON auth_oauth_access_token (session_id);
CREATE INDEX auth_oauth_access_token_user_id_idx ON auth_oauth_access_token (user_id);
CREATE INDEX auth_oauth_access_token_authorization_code_id_idx
  ON auth_oauth_access_token (authorization_code_id);
CREATE INDEX auth_oauth_access_token_refresh_id_idx ON auth_oauth_access_token (refresh_id);

-- Which clients each member of staff has approved, for what.
CREATE TABLE auth_oauth_consent (
  id                          text PRIMARY KEY,
  client_id                   text NOT NULL REFERENCES auth_oauth_client (client_id) ON DELETE CASCADE,
  user_id                     text REFERENCES auth_user (id) ON DELETE CASCADE,
  reference_id                text,
  resources                   jsonb,
  requested_user_info_claims  jsonb,
  scopes                      jsonb NOT NULL,
  created_at                  timestamptz NOT NULL,
  updated_at                  timestamptz NOT NULL
);
CREATE INDEX auth_oauth_consent_client_id_idx ON auth_oauth_consent (client_id);
CREATE INDEX auth_oauth_consent_user_id_idx ON auth_oauth_consent (user_id);

-- Used `private_key_jwt` assertions, against replay. RL One's clients don't use them.
CREATE TABLE auth_oauth_client_assertion (
  id          text PRIMARY KEY,
  expires_at  timestamptz NOT NULL
);

-- No screen shows these, and tokens change on every refresh: keep them out of the live feed.
CREATE OR REPLACE FUNCTION live_changes_ignores(table_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT table_name IN (
    'live_changes', '__alchemy_migrations', 'auth_account', 'auth_session',
    'auth_verification', 'orderline_import_keys', 'search_documents',
    'change_history', 'change_history_tables',
    'auth_jwks', 'auth_oauth_client', 'auth_oauth_resource', 'auth_oauth_client_resource',
    'auth_oauth_refresh_token', 'auth_oauth_access_token', 'auth_oauth_consent',
    'auth_oauth_client_assertion'
  )
$$;

SELECT track_live_changes();
