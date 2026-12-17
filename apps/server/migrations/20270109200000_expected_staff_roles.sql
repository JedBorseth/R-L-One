-- Roles for staff who have not signed in yet (docs/auth.md, "Roles and permissions"), by work
-- email. A role needs an `auth_user` row and Microsoft sign-in makes that row, so an admin's
-- choice waits here. The first time the person is seen with no role, the website moves their
-- rows into staff_roles (apps/web/src/server/staff-access.ts) and logs it as the admin's grant.

CREATE TABLE expected_staff_roles (
  -- As auth_user.email: lower case, staff only.
  email       text NOT NULL CHECK (email = lower(email) AND email LIKE '%@rlpackaging.ca'),
  role        text NOT NULL CHECK (role IN (
                'admin', 'manager', 'sales', 'estimating', 'production',
                'shopfloor', 'purchasing', 'accounts', 'readonly', 'driver'
              )),
  granted_by  text REFERENCES auth_user (id) ON DELETE SET NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, role)
);

SELECT track_live_changes();
