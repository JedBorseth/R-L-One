-- MCP tools that change records (docs/mcp.md) need the `rlone:write` OAuth scope, which
-- apps/web/src/server/auth-options.ts now offers and gives new client registrations.
-- Better Auth refuses an authorize request for a scope its client didn't register with, so
-- the clients Claude has already registered get it too. This only lets them ask: each person
-- still chooses on the consent page, and tokens already issued keep the scopes they have.
UPDATE auth_oauth_client
SET scopes = scopes || '["rlone:write"]'::jsonb
WHERE scopes ? 'offline_access'
  AND NOT scopes ? 'rlone:write';
