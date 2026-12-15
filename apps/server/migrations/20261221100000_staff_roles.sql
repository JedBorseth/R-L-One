-- Roles and access for staff (docs/auth.md, "Roles and permissions").
--
-- Everyone signs in with Microsoft 365, but signing in no longer opens everything: a user
-- needs at least one role, which an admin gives on Setup > Users. The roles are fixed in
-- code (packages/domain/src/Permissions.ts); a role added there needs a migration to widen
-- the check below. Users are disabled rather than deleted, so `created_by` references hold.

CREATE TABLE staff_roles (
  user_id     text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN (
                'admin', 'manager', 'sales', 'estimating', 'production',
                'shopfloor', 'purchasing', 'accounts', 'readonly'
              )),
  -- NULL when the role came from configuration (ADMIN_EMAILS) or a test sign-in.
  granted_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

-- A row here means the user is disabled: refused on every call and unable to sign in.
CREATE TABLE staff_disabled (
  user_id      text PRIMARY KEY REFERENCES auth_user (id) ON DELETE CASCADE,
  disabled_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  disabled_at  timestamptz NOT NULL DEFAULT now()
);

-- Every change to someone's access, append-only.
CREATE TABLE staff_access_audit (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  -- NULL when the change came from configuration (ADMIN_EMAILS) or a test sign-in.
  actor_id  text REFERENCES auth_user (id) ON DELETE SET NULL,
  user_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  action    text NOT NULL CHECK (action IN ('grant', 'revoke', 'disable', 'enable')),
  role      text,
  CHECK ((action IN ('grant', 'revoke')) = (role IS NOT NULL))
);
CREATE INDEX staff_access_audit_user_idx ON staff_access_audit (user_id, at DESC);
CREATE INDEX staff_access_audit_at_idx ON staff_access_audit (at DESC);
