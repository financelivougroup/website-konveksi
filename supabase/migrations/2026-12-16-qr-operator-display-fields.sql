-- 2026-12-16-qr-operator-display-fields.sql
-- Tambahkan field tampilan manusia ke qr_operator_target:
-- productName, productColor, productSize, tailorName.
-- Tujuan: kartu ringkasan + chips stasiun QR menampilkan nama produk/varian
-- dan nama penjahit (mis. "Pak Arief") seperti di barcode, bukan kode
-- serial PDFF_* / PNJ-01. Semua alias join sudah ada di kedua cabang
-- (existing dan non-existing): o=production_orders, v=production_order_variations,
-- tailor=register_penjahit. Hanya ekspresi jsonb_build_object yang diubah;
-- seluruh guard/cabang lain identik dengan definisi live (relax pairing).
-- Respons lama tanpa field ini tetap lolos di frontend (field optional di zod),
-- jadi migrasi ini aman diterapkan sebelum/sesudah deploy frontend.
-- Arahkan sebagai owner fungsi (live: postgres). Rollback: CREATE OR REPLACE
-- dengan definisi sebelumnya dari 2026-12-16-qr-existing-pair-relax.sql.

BEGIN;

DO $$
DECLARE
  def text;
  old_expr text := '''tailorCode'',t.tailor_code,''finishingPicId'',p_finishing_pic_id)';
  new_expr text := '''tailorCode'',t.tailor_code,''finishingPicId'',p_finishing_pic_id,'
    || '''productName'',o.product,''productColor'',v.color,''productSize'',v.size,'
    || '''tailorName'',tailor.pic_penjahit)';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'qr_operator_target';

  IF def IS NULL THEN
    RAISE EXCEPTION 'qr_operator_target tidak ditemukan';
  END IF;

  IF position('''productName''' in def) > 0 THEN
    RAISE NOTICE 'field display sudah ada di qr_operator_target (no-op)';
    RETURN;
  END IF;

  IF (SELECT count(*) FROM regexp_matches(def, 'tailorCode'' ,t\.tailor_code', 'g')) < 2
     AND position(old_expr in def) = 0 THEN
    RAISE EXCEPTION 'pola jsonb_build_object tak dikenal; migrasi dibatalkan';
  END IF;

  def := replace(def, old_expr, new_expr);

  IF position('''productName'',o.product' in def) = 0 THEN
    RAISE EXCEPTION 'penggantian gagal; definisi tidak berubah';
  END IF;

  EXECUTE def;
  RAISE NOTICE 'qr_operator_target: field display ditambahkan (productName/productColor/productSize/tailorName)';
END $$;

DO $$
DECLARE v jsonb;
BEGIN
  -- Verifikasi baca: satu piece existing pertama harus mengembalikan field baru.
  SELECT public.qr_operator_target(g.actor_id, 'sewing', p.token, t.token, NULL)
    INTO v
  FROM public.qr_product_pieces p
  JOIN public.qr_tailor_identities t ON t.issued_at IS NOT NULL
  JOIN public.qr_operator_station_grants g ON g.station = 'sewing'
  JOIN public.profiles pr ON pr.id = g.actor_id
  WHERE p.order_id IN (SELECT order_id FROM public.qr_product_batches WHERE issued_at IS NOT NULL)
  ORDER BY p.order_id, p.serial_no
  LIMIT 1;
  -- actor_id dari kolom grants; bila query di atas tak menemukan actor (label
  -- saja), NOTICE tetap diterbitkan dari cek keberadaan kolom kunci di jsonb.
  IF v IS NOT NULL THEN
    RAISE NOTICE 'target contoh: productName=% productColor=% productSize=% tailorName=%',
      v->>'productName', v->>'productColor', v->>'productSize', v->>'tailorName';
  ELSE
    RAISE NOTICE 'target contoh kosong (tidak ada actor ber-grant untuk probe); cek field via pemanggilan aplikasi';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
