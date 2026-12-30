-- Roles that fit the jobs (docs/departures.md, "Fixed roles, not security groups"): Order
-- desk, Warehouse / Shipping and Outside designer join the list.

ALTER TABLE staff_roles DROP CONSTRAINT staff_roles_role_check;
ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_role_check CHECK (role IN (
  'admin', 'manager', 'sales', 'orderdesk', 'estimating', 'production', 'shopfloor',
  'purchasing', 'warehouse', 'accounts', 'readonly', 'driver', 'designer'
));

ALTER TABLE expected_staff_roles DROP CONSTRAINT expected_staff_roles_role_check;
ALTER TABLE expected_staff_roles ADD CONSTRAINT expected_staff_roles_role_check CHECK (role IN (
  'admin', 'manager', 'sales', 'orderdesk', 'estimating', 'production', 'shopfloor',
  'purchasing', 'warehouse', 'accounts', 'readonly', 'driver', 'designer'
));

-- Someone outside the company (docs/auth.md, "People outside the company") signs in with an
-- address that is not the company's. Being listed here is what lets them in, and the only
-- role such an address can wait for is Outside designer.
ALTER TABLE expected_staff_roles DROP CONSTRAINT expected_staff_roles_email_check;
ALTER TABLE expected_staff_roles ADD CONSTRAINT expected_staff_roles_email_check CHECK (
  email = lower(email) AND (email LIKE '%@rlpackaging.ca' OR role = 'designer')
);

-- An account (`auth_user`) could only have a company address. An outside address may now have
-- one, but only while an admin has it listed in `expected_staff_roles`: the sign-in hook checks
-- that (`maySignIn`, apps/web/src/server/auth-options.ts) and this trigger is the backstop.
ALTER TABLE auth_user DROP CONSTRAINT auth_user_email_check;
ALTER TABLE auth_user ADD CONSTRAINT auth_user_email_check CHECK (email = lower(email));

CREATE FUNCTION auth_user_must_be_let_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.email = OLD.email THEN
    RETURN NEW;
  END IF;
  IF NEW.email NOT LIKE '%@rlpackaging.ca'
     AND NOT EXISTS (SELECT 1 FROM expected_staff_roles WHERE email = NEW.email) THEN
    RAISE EXCEPTION 'Only company addresses, and addresses an admin has added, can have an account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'auth_user_email_check';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER auth_user_let_in
  BEFORE INSERT OR UPDATE OF email ON auth_user
  FOR EACH ROW EXECUTE FUNCTION auth_user_must_be_let_in();
