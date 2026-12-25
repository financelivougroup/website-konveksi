-- Penerima di riwayat Receive dan di langkah Receive kartu order.
-- Form gudang menyimpan ID karyawan. ID itu tetap dikirim sebagai picId; picName untuk ditampilkan.
-- Menambal isi fungsi yang terpasang, jadi aman dijalankan ulang dan tidak menimpa penjaga lain.
DO $migrasi$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.receive_warehouse_history()'::regprocedure);
  IF position('picName' in d) = 0 THEN
    n := regexp_replace(d, '''picId''\s*,\s*pic\s*,',
      '''picId'',pic,''picName'',coalesce((select r.pic_penjahit from public.register_penjahit r where r.id::text=btrim(e.pic)),e.pic),');
    IF n = d THEN RAISE EXCEPTION 'receive_warehouse_history: picId tidak ditemukan'; END IF;
    EXECUTE n;
  END IF;

  d := pg_get_functiondef('public.receive_progress_get(text)'::regprocedure);
  IF position('picName' in d) = 0 THEN
    n := regexp_replace(d, '''picId''\s*,\s*o\.material_receipt_pic_id\s*,',
      '''picId'', o.material_receipt_pic_id,
    ''picName'', COALESCE((SELECT r.pic_penjahit FROM public.register_penjahit r WHERE r.id::text = btrim(o.material_receipt_pic_id)), o.material_receipt_pic_id),');
    IF n = d THEN RAISE EXCEPTION 'receive_progress_get: picId tidak ditemukan'; END IF;
    EXECUTE n;
  END IF;
END $migrasi$;
