-- Mode pengembangan aplikasi berjalan sebagai `anon` (VITE_DEV_AUTO_LOGIN):
-- UI memakai profil lokal tanpa sesi Supabase Auth, sehingga setiap RPC yang
-- hanya di-grant ke `authenticated` menjawab "permission denied for function".
-- Kembalikan perilaku sebelum migrasi di-replay: fungsi yang memang dipakai
-- aplikasi (yang saat ini punya grant untuk `authenticated`) juga boleh
-- dieksekusi `anon` di stack lokal.
DO $$
DECLARE fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
       AND p.proacl::text LIKE '%authenticated=X%'
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', fn.sig);
  END LOOP;
END
$$;
