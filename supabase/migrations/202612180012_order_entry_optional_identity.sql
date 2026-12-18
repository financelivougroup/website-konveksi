-- Client references are optional outside the Pancake brands. Preserve the
-- allocator's existing empty product_key bucket; never invent a client SKU.
-- For a missing SKU, scope variation IDs to the actual PO returned by INSERT.
do $migration$
declare
  f regprocedure := 'public.order_entry_save(text,text,text,text,text,text,jsonb,jsonb,text)'::regprocedure;
  d text := pg_get_functiondef(f);
begin
  if position('wajib untuk Livou dan Cassca' in d)>0 then return; end if;
  if (select md5(prosrc) from pg_proc where oid=f) <> '25ee40dcde738f9a0e4298eb8a873ccf' then
    raise exception 'Unexpected order_entry_save definition; expected Request migration 007';
  end if;
  d := replace(d, $old$  IF NULLIF(btrim(p_production_code), '') IS NULL
    OR NULLIF(btrim(COALESCE(p_client_production_code, '')), '') IS NULL
    OR NULLIF(btrim(p_product_id), '') IS NULL$old$, $new$  p_client_production_code := nullif(btrim(p_client_production_code), '');
  p_product_id := nullif(btrim(p_product_id), '');
  IF lower(btrim(p_brand)) IN ('livou','cassca') AND
     (p_client_production_code IS NULL OR p_product_id IS NULL) THEN
    RAISE EXCEPTION 'Kode produksi client dan Product ID wajib untuk Livou dan Cassca' USING ERRCODE='22023';
  END IF;
  IF NULLIF(btrim(p_production_code), '') IS NULL$new$);
  d := replace(d, 'Kode produksi, kode produksi client, Product ID, product, buyer, dan pengguna wajib diisi',
    'Kode produksi, product, client, dan pengguna wajib diisi');
  -- Compare legacy blanks and nulls as the same missing value, not an identity change.
  d := replace(d, 'v_po.product_id IS DISTINCT FROM btrim(p_product_id)',
    $sql$nullif(btrim(v_po.product_id), '') IS DISTINCT FROM p_product_id$sql$);
  d := replace(d, 'v_po.client_production_code IS DISTINCT FROM btrim(p_client_production_code)',
    $sql$nullif(btrim(v_po.client_production_code), '') IS DISTINCT FROM p_client_production_code$sql$);
  d := replace(d, 'btrim(p_product_id) ||', 'coalesce(p_product_id, v_production_code) ||');
  execute d;
end $migration$;
