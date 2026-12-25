-- GoTrue may set admin metadata in an UPDATE immediately after the initial INSERT.
CREATE OR REPLACE TRIGGER provision_dashboard_account_metadata AFTER UPDATE OF raw_app_meta_data ON auth.users FOR EACH ROW
WHEN (NEW.raw_app_meta_data ? 'dashboard_provision' AND (OLD.raw_app_meta_data->'dashboard_provision') IS NULL)
EXECUTE FUNCTION public.provision_dashboard_account();
