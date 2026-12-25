-- Live masih memakai order_entry_save versi pemulihan data Excel:
--   1. Product ID wajib untuk semua client. Nilainya diturunkan dari kode produksi
--      client, jadi mengosongkan kode client selalu ditolak.
--   2. Order baru selalu ditolak (LOCAL_RESTORE_EXISTING_ORDER_ONLY).
-- Samakan aturan order baru dengan 202612180007 dan 202612180012: kode produksi
-- client dan Product ID hanya wajib untuk Livou dan Cassca. Jalur edit order
-- import (kode dan ID variasi tetap, partial draft, Qty Planning) tidak berubah.
-- Database yang sudah memakai versi Request (lokal) dilewati.
do $migration$
declare
  f regprocedure := 'public.order_entry_save(text,text,text,text,text,text,jsonb,jsonb,text)'::regprocedure;
  d text := pg_get_functiondef(f);
  potongan record;
  n integer;
begin
  if position('LOCAL_RESTORE_EXISTING_ORDER_ONLY' in d) = 0 then
    if position('wajib untuk Livou dan Cassca' in d) = 0 then
      raise exception 'Unexpected order_entry_save definition';
    end if;
    return;
  end if;
  if (select md5(prosrc) from pg_proc where oid = f) <> 'b350d03dc896bbd65afba516704721a8' then
    raise exception 'order_entry_save changed since review; compare before patching';
  end if;

  for potongan in select * from (values
    (1, 1, $lama$    OR NULLIF(btrim(p_product_id), '') IS NULL
$lama$, ''),
    (2, 1, $lama$  IF NULLIF(btrim(p_production_code), '') IS NULL$lama$,
$baru$  p_client_production_code := nullif(btrim(p_client_production_code), '');
  p_product_id := nullif(btrim(p_product_id), '');
  IF lower(btrim(p_brand)) IN ('livou','cassca') AND
     (p_client_production_code IS NULL OR p_product_id IS NULL) THEN
    RAISE EXCEPTION 'Kode produksi client dan Product ID wajib untuk Livou dan Cassca' USING ERRCODE='22023';
  END IF;
  IF NULLIF(btrim(p_production_code), '') IS NULL$baru$),
    (3, 1, 'Kode produksi, kode produksi client, Product ID, product, buyer, dan pengguna wajib diisi',
      'Kode produksi, product, client, dan pengguna wajib diisi'),
    (4, 1, $lama$    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'LOCAL_RESTORE_EXISTING_ORDER_ONLY';$lama$,
$baru$    PERFORM public.sampling_require_role(true);
    IF jsonb_array_length(p_variations) = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Minimal satu variasi wajib diisi';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_variations) AS x(color text, size text)
      WHERE NULLIF(btrim(color), '') IS NULL OR NULLIF(btrim(size), '') IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Setiap variasi wajib memiliki warna dan size';
    END IF;
    v_order_id := 'PO-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    INSERT INTO public.production_orders (
      id, product_note, client_production_code, product_id, product, brand, status, created_by, created_at, lifecycle_stage
    ) VALUES (
      v_order_id, btrim(p_production_code), p_client_production_code, p_product_id,
      btrim(p_product), btrim(p_brand), 'DRAFT', auth.uid()::text, v_now, 'REQUEST'
    ) RETURNING product_note INTO v_production_code;$baru$),
    (5, 1, $lama$    -- On this imported dataset existing production codes are business identities.$lama$,
$baru$    IF v_po.lifecycle_stage = 'REQUEST' AND v_po.status = 'DRAFT' AND
      (v_po.product IS DISTINCT FROM btrim(p_product) OR v_po.brand IS DISTINCT FROM btrim(p_brand)
       OR nullif(btrim(v_po.product_id), '') IS DISTINCT FROM p_product_id
       OR nullif(btrim(v_po.client_production_code), '') IS DISTINCT FROM p_client_production_code) THEN
      RAISE EXCEPTION 'SAMPLE_IDENTITY_MISMATCH' USING ERRCODE = '22023';
    END IF;

    -- On this imported dataset existing production codes are business identities.$baru$),
    -- Tanpa SKU, ID variasi memakai kode PO yang benar-benar terbit, bukan ID karangan.
    (6, 2, $lama$btrim(p_product_id)||'-'||public.production_color_abbreviation(v_input_structure->>'color')$lama$,
      $baru$coalesce(p_product_id,v_production_code)||'-'||public.production_color_abbreviation(v_input_structure->>'color')$baru$),
    (7, 1, $lama$btrim(p_product_id) || '-' || public.production_color_abbreviation(pov.color)$lama$,
      $baru$coalesce(p_product_id, v_production_code) || '-' || public.production_color_abbreviation(pov.color)$baru$)
  ) as t(no, jumlah, lama, baru) order by no loop
    n := (length(d) - length(replace(d, potongan.lama, ''))) / length(potongan.lama);
    if n <> potongan.jumlah then
      raise exception 'Anchor % matched % times, expected %', potongan.no, n, potongan.jumlah;
    end if;
    d := replace(d, potongan.lama, potongan.baru);
  end loop;
  execute d;
end $migration$;
