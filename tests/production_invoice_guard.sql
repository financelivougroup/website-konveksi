-- Jalankan sesudah migrasi 20261229050000 sebagai superuser di database sekali pakai, bukan di live.
-- Tanpa transaksi sendiri: seluruh data karangan dibatalkan di akhir blok, juga bila lolos.

-- Satu order dengan satu WO per variasi. Qty POS sengaja 0, seperti semua order baru.
-- Trigger dimatikan hanya di sini, supaya catatan lama yang tidak konsisten bisa ditiru.
CREATE FUNCTION pg_temp.batch(po text, c int[], s int[], f int[] DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE i int; v uuid; price uuid;
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.production_orders(id,brand,product,product_id,product_note,client_production_code,lifecycle_stage,status)
    VALUES (po,'Client Uji','Baju Uji','UJI-'||po,'PO/'||po,'KLIEN-'||po,'PROGRESS','PULLED');
  INSERT INTO public.production_order_prices(production_order_id,total_per_piece) VALUES (po,800) RETURNING id INTO price;
  INSERT INTO public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
    SELECT price,x,x,100 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing']) x;
  FOR i IN 1..cardinality(c) LOOP
    v := gen_random_uuid();
    INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity,planned_quantity) VALUES (v,po,'Hitam',i::text,0,c[i]);
    INSERT INTO public.work_orders(id,source_order_id,source_variation_id,work_code,product_note,quantity,prod_status,invoice_status)
      VALUES (po||'-'||i,po,v,'WO-'||po||'-'||i,'PO/'||po,0,'PROGRESS','NONE');
    -- Nol berarti belum ada catatannya sama sekali.
    INSERT INTO public.cutting_records(id,work_order_id,total_cutting) SELECT po||'-'||i,po||'-'||i,c[i] WHERE c[i]>0;
    INSERT INTO public.sewing_records(id,work_order_id,qty_selesai) SELECT po||'-'||i,po||'-'||i,s[i] WHERE s[i]>0;
    INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) SELECT po||'-'||i,po||'-'||i,f[i] WHERE f[i]>0;
  END LOOP;
  SET LOCAL session_replication_role = origin;
  RETURN po;
END $$;

-- Jalankan perintah sebagai akun Owner yang login. NULL berarti berhasil, selain itu pesan penolakannya.
CREATE FUNCTION pg_temp.coba(perintah text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE perintah;
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  RETURN CASE WHEN n<>1 THEN n||' baris' END;
EXCEPTION WHEN raise_exception OR check_violation OR unique_violation OR insufficient_privilege THEN RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.tagih(po text, pcs int, rate int DEFAULT 800, wo text DEFAULT NULL, total int DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.coba(format('INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code)
    VALUES (true,%L,%L,%s,%L,%s,%s,%L)',po,coalesce(wo,po||'-1'),pcs,(SELECT id FROM public.production_order_prices WHERE production_order_id=po),
    rate,coalesce(total,pcs*rate),'INV-'||gen_random_uuid()))
$$;

CREATE FUNCTION pg_temp.cek(kasus text, hasil text, harapan text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF hasil IS DISTINCT FROM harapan THEN
    RAISE EXCEPTION 'GAGAL %: dapat %, seharusnya %', kasus, coalesce(hasil,'lolos'), coalesce(harapan,'lolos');
  END IF;
  RAISE NOTICE 'ok: % (%)', kasus, coalesce(hasil,'lolos');
END $$;

DO $test$
DECLARE
  owner uuid := gen_random_uuid();
  belum constant text := 'INVOICE_PRODUCTION_INCOMPLETE';
  beda constant text := 'INVOICE_ORDER_MISMATCH';
  terkunci constant text := 'Cutting sudah ditagih dan tidak bisa diubah.';
  jahit constant text := 'INSERT INTO public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan)
    SELECT id||''-sisa'',id,work_code,''Penjahit Manual Uji'',%2$s,(clock_timestamp() AT TIME ZONE ''Asia/Jakarta'')::date FROM public.work_orders WHERE id=%1$L';
  finishing constant text := 'INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES (%1$L||''-sisa'',%1$L,%2$s)';
  k record; po text;
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.profiles(id,username,display_name,role) VALUES (owner,'uji_'||left(owner::text,8),'Owner Uji','owner');
  SET LOCAL session_replication_role = origin;
  PERFORM set_config('request.jwt.claim.sub',owner::text,true),
          set_config('request.jwt.claims',json_build_object('sub',owner,'role','authenticated')::text,true);

  -- Batas sisa jahit. Semua kasus tanpa finishing penuh, tanpa baris kancing, dan dengan qty POS 0.
  FOR k IN SELECT * FROM (VALUES
    ('cutting 351 sisa 51 ditolak','{100,100,100,51}'::int[],'{100,100,100,0}'::int[],'{}'::int[],belum),
    ('cutting 351 sisa 31 ditolak','{100,100,100,51}','{100,100,100,20}','{}',belum),
    ('cutting 351 sisa 30 lolos 351 pcs','{100,100,100,51}','{100,100,100,21}','{}',NULL),
    ('sisa dijumlah dari semua variasi','{100,100}','{85,84}','{}',belum),
    ('cutting 60 sisa 30 ditolak','{30,30}','{30,0}','{}',belum),
    ('cutting 60 sisa 1 ditolak','{30,30}','{30,29}','{}',belum),
    ('cutting 60 selesai dijahit lolos','{30,30}','{30,30}','{}',NULL),
    ('cutting 61 sisa 30 lolos','{31,30}','{31,0}','{}',NULL),
    ('sebagian finishing lolos','{50,50}','{50,45}','{50,10}',NULL),
    ('satu WO tanpa cutting ditolak','{100,0}','{100,0}','{}',belum),
    ('jahit melebihi cutting ditolak','{100,100}','{110,90}','{}',belum),
    ('finishing melebihi jahit ditolak','{100,100}','{100,90}','{100,91}',belum)
  ) AS t(kasus,c,s,f,harapan) LOOP
    po := pg_temp.batch(gen_random_uuid()::text,k.c,k.s,k.f);
    PERFORM pg_temp.cek(k.kasus,pg_temp.tagih(po,(SELECT sum(x)::int FROM unnest(k.c) x)),k.harapan);
    IF k.harapan IS NULL AND NOT EXISTS(SELECT FROM public.invoices WHERE production_order_id=po
        AND pcs_linked=(SELECT sum(x) FROM unnest(k.c) x) AND total_amount=pcs_linked*800) THEN
      RAISE EXCEPTION 'GAGAL %: invoice tidak menagih total cutting',k.kasus;
    END IF;
  END LOOP;

  -- Angka tagihan harus total cutting x harga order.
  po := pg_temp.batch(gen_random_uuid()::text,'{100,100,100,51}','{100,100,100,21}');
  PERFORM pg_temp.cek('pcs yang sudah dijahit saja ditolak',pg_temp.tagih(po,321),beda);
  PERFORM pg_temp.cek('pcs di atas total cutting ditolak',pg_temp.tagih(po,352),beda);
  PERFORM pg_temp.cek('total bukan pcs x harga ditolak',pg_temp.tagih(po,351,total=>1),beda);
  PERFORM pg_temp.cek('harga usang ditolak',pg_temp.tagih(po,351,801),beda);
  PERFORM pg_temp.cek('WO wakil dari order lain ditolak',
    pg_temp.tagih(po,351,wo=>pg_temp.batch(gen_random_uuid()::text,'{70}','{70}')||'-1'),beda);
  UPDATE public.work_orders SET quantity=500 WHERE source_order_id=po;
  PERFORM pg_temp.cek('qty POS tidak ikut menentukan',pg_temp.tagih(po,351),NULL);
  PERFORM pg_temp.cek('invoice kedua ditolak',pg_temp.tagih(po,351,wo=>po||'-2'),'INVOICE_ALREADY_EXISTS');
  PERFORM pg_temp.cek('tautan invoice tidak bisa dipindah',
    pg_temp.coba(format('UPDATE public.invoices SET work_order_id=%L WHERE production_order_id=%L',po||'-2',po)),'INVOICE_LINK_IMMUTABLE');

  -- Order non-QR yang sudah lunas: sisa 30 pcs di WO ke-4 masih bisa dicatat manual, sebatas cutting dan jahitnya.
  UPDATE public.work_orders SET invoice_status='PAID',prod_status='INVOICED' WHERE source_order_id=po;
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES (2000000103,'Penjahit Manual Uji','Aktif','Penjahit');
  INSERT INTO public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,note,submitted_by,status,photos)
    SELECT gen_random_uuid(),2000000103,'Penjahit Manual Uji',d.keys[1],'Baju Uji','Client Uji',1,current_date,1,'',owner,'approved',ARRAY['uji/tes.jpg']
      FROM public.tailor_design_order_keys d WHERE d.oid=po;
  INSERT INTO public.planning_produksi(nama_penjahit,product,qty,bulan_target,status,approved_tailor_id,approved_order_id,approved_design_key)
    SELECT 'Penjahit Manual Uji','Baju Uji',30,to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta','YYYY-MM'),'approved',2000000103,po,d.keys[1]
      FROM public.tailor_design_order_keys d WHERE d.oid=po;
  SET LOCAL session_replication_role = origin;
  FOR k IN SELECT * FROM (VALUES
    ('jahit manual 31 pcs melebihi cutting ditolak',jahit,31,'PRODUCTION_QTY_EXCEEDED'),
    ('jahit manual sisa 30 pcs sesudah lunas',jahit,30,NULL),
    ('finishing manual 52 pcs melebihi jahit ditolak',finishing,52,'PRODUCTION_QTY_EXCEEDED'),
    ('finishing manual 51 pcs sesudah lunas',finishing,51,NULL)
  ) AS t(kasus,perintah,qty,harapan) LOOP
    PERFORM pg_temp.cek(k.kasus,pg_temp.coba(format(k.perintah,po||'-4',k.qty)),k.harapan);
  END LOOP;

  -- Cutting terkunci sejak invoice terbit, termasuk catatan baru untuk variasi tambahan.
  PERFORM pg_temp.cek('ubah cutting sesudah invoice ditolak',
    pg_temp.coba(format('UPDATE public.cutting_records SET total_cutting=99 WHERE id=%L',po||'-1')),terkunci);
  PERFORM pg_temp.cek('hapus cutting sesudah invoice ditolak',
    pg_temp.coba(format('DELETE FROM public.cutting_records WHERE id=%L',po||'-4')),terkunci);
  INSERT INTO public.work_orders(id,source_order_id,quantity,prod_status,invoice_status) VALUES (po||'-5',po,0,'NEW','NONE');
  PERFORM pg_temp.cek('cutting baru sesudah invoice ditolak',
    pg_temp.coba(format('INSERT INTO public.cutting_records(id,work_order_id,total_cutting) VALUES (%1$L,%1$L,5)',po||'-5')),terkunci);
  PERFORM pg_temp.cek('PIC cutting masih bisa dikoreksi',
    pg_temp.coba(format('UPDATE public.cutting_records SET execution_pic=%L WHERE id=%L','PIC Uji',po||'-1')),NULL);
  PERFORM pg_temp.cek('invoice dihapus',pg_temp.coba(format('DELETE FROM public.invoices WHERE production_order_id=%L',po)),NULL);
  PERFORM pg_temp.cek('cutting bisa diubah lagi tanpa invoice',
    pg_temp.coba(format('UPDATE public.cutting_records SET total_cutting=101 WHERE id=%L',po||'-1')),NULL);

  -- Tautan variasi dan invoice lama yang hanya cocok lewat kode.
  po := pg_temp.batch(gen_random_uuid()::text,'{50,50}','{50,50}');
  INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity) VALUES (gen_random_uuid(),po,'Putih','1',0);
  PERFORM pg_temp.cek('variasi tanpa WO ditolak',pg_temp.tagih(po,100),belum);
  DELETE FROM public.production_order_variations WHERE production_order_id=po AND color='Putih';
  UPDATE public.work_orders SET source_variation_id=NULL WHERE id=po||'-2';
  PERFORM pg_temp.cek('WO tanpa variasi ditolak',pg_temp.tagih(po,100),belum);

  po := pg_temp.batch(gen_random_uuid()::text,'{50,50}','{50,50}');
  DELETE FROM public.production_order_price_components c USING public.production_order_prices p
    WHERE p.id=c.order_price_id AND p.production_order_id=po AND c.component_key='obras';
  UPDATE public.production_order_prices SET total_per_piece=800 WHERE production_order_id=po;
  PERFORM pg_temp.cek('harga belum lengkap ditolak',pg_temp.tagih(po,100),beda);

  po := pg_temp.batch(gen_random_uuid()::text,'{50,50}','{50,50}');
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.invoices(work_code,client_production_code,invoice_code) VALUES ('KLIEN-'||po,'PO/'||po,'LAMA-'||po);
  SET LOCAL session_replication_role = origin;
  PERFORM pg_temp.cek('invoice lama tanpa tautan tetap dikenali',pg_temp.tagih(po,100),'INVOICE_ALREADY_EXISTS');

  RAISE EXCEPTION USING ERRCODE='ZX001';
EXCEPTION WHEN SQLSTATE 'ZX001' THEN
  RAISE NOTICE 'LOLOS production_invoice_guard';
END $test$;
