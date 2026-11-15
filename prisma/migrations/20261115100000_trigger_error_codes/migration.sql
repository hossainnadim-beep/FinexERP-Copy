-- The protective triggers used SQLSTATE 23001 (restrict_violation), which the
-- database driver reports as a generic "foreign key constraint violated" and
-- hides the real message. Re-create them with the default SQLSTATE (P0001) so
-- the explanatory message reaches the application and the logs.

CREATE OR REPLACE FUNCTION accounts_protect_system() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.system_role IS NOT NULL THEN
      RAISE EXCEPTION 'System account "%" cannot be deleted', OLD.name;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.system_role IS NOT NULL THEN
    IF NEW.is_active = false THEN
      RAISE EXCEPTION 'System account "%" cannot be deactivated', OLD.name;
    END IF;
    IF NEW.system_role IS DISTINCT FROM OLD.system_role
       OR NEW.account_type_code <> OLD.account_type_code
       OR NEW.company_id <> OLD.company_id THEN
      RAISE EXCEPTION 'The role and type of system account "%" cannot be changed', OLD.name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;
