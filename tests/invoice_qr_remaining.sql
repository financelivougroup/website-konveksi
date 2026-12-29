-- Jalankan sesudah migrasi 20261229050000 sebagai superuser di database sekali pakai berskema live.
-- Tanpa transaksi sendiri: seluruh data karangan dibatalkan di akhir blok, juga bila lolos.
-- Alur penuh satu batch QR lewat RPC asli: jahit 40 dari 70 pcs, tagih, lunasi, lalu catat sisanya.

CREATE FUNCTION pg_temp.sebagai(akun uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub',akun::text,true),
         set_config('request.jwt.claims',json_build_object('sub',akun,'role','authenticated')::text,true)
$$;

-- Jalankan perintah sebagai akun yang login. NULL berarti berhasil, selain itu pesan penolakannya.
CREATE FUNCTION pg_temp.coba(perintah text, baris int DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE perintah;
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  RETURN CASE WHEN n<>baris THEN n||' baris' END;
EXCEPTION WHEN raise_exception OR check_violation OR insufficient_privilege THEN RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.cek(kasus text, hasil text, harapan text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF hasil IS DISTINCT FROM harapan THEN
    RAISE EXCEPTION 'GAGAL %: dapat %, seharusnya %', kasus, coalesce(hasil,'lolos'), coalesce(harapan,'lolos');
  END IF;
  RAISE NOTICE 'ok: % (%)', kasus, coalesce(hasil,'lolos');
END $$;

-- Satu pcs lewat Stasiun QR: scan, unggah video, lalu simpan.
CREATE FUNCTION pg_temp.jahit(akun uuid, pcs uuid, stiker uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r uuid;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_pair('sewing',pcs,stiker);
  r := (public.qr_operator_reserve_video('sewing',pcs,stiker,NULL,'video/mp4',3)->>'reservationId')::uuid;
  SET LOCAL ROLE service_role;
  PERFORM public.qr_evidence_video_attest(akun,r,'qr-evidence-video/v1/'||r||'.mp4','video/mp4',3,'uji',repeat('c',64));
  SET LOCAL ROLE authenticated;
  PERFORM public.qr_operator_finalize(r);
  RESET ROLE;
END $$;

CREATE FUNCTION pg_temp.target(akun uuid, tahap text, pcs uuid, stiker uuid, petugas int DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(public.qr_operator_target(akun,tahap,pcs,stiker,petugas)->>'stage','ditolak')
$$;

DO $test$
DECLARE
  owner uuid := gen_random_uuid();
  tanpa_hak uuid := gen_random_uuid();
  po text := gen_random_uuid()::text;
  penjahit int := 2000000101; pic int := 2000000102;
  stiker uuid := gen_random_uuid();
  tolak constant text := 'QR_PAIR_DENIED';
  kunci constant text := 'QR_ENROLLED_WRITE_DENIED';
  v uuid; price uuid; pcs uuid[]; b public.qr_product_batches; i int; k record; hasil text;
BEGIN
  -- Data dasar. Trigger dimatikan hanya di bagian ini.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.profiles(id,username,display_name,role) VALUES
    (owner,'uji_'||left(owner::text,8),'Owner Uji','owner'),(tanpa_hak,'uji_'||left(tanpa_hak::text,8),'Tanpa Hak','owner');
  INSERT INTO public.app_settings(key,value) VALUES ('qr_operator_activation_ready','true') ON CONFLICT (key) DO UPDATE SET value='true';
  INSERT INTO public.qr_operator_enrollment_epoch(singleton) VALUES (true) ON CONFLICT DO NOTHING;
  INSERT INTO public.qr_operator_station_grants(actor_id,station) VALUES (owner,'sewing'),(owner,'finishing');
  INSERT INTO public.register_penjahit(id,pic_penjahit,status,posisi) VALUES
    (penjahit,'Penjahit Uji','Aktif','Penjahit'),(pic,'Finishing Uji','Aktif','Finishing');
  INSERT INTO public.qr_tailor_identities(token,tailor_code,tailor_id,avatar_key,issued_at,issued_by)
    VALUES (stiker,'UJI-1',penjahit,'biru',clock_timestamp(),owner);
  INSERT INTO public.production_orders(id,brand,product,product_id,product_note,client_production_code,lifecycle_stage,status)
    VALUES (po,'Client Uji','Baju Uji','UJI-'||po,'PO/'||po,'KLIEN-'||po,'PROGRESS','PULLED');
  INSERT INTO public.production_order_prices(production_order_id,total_per_piece) VALUES (po,800) RETURNING id INTO price;
  INSERT INTO public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
    SELECT price,x,x,100 FROM unnest(ARRAY['potong','jahit','obras','finishing','operational','material_basic','margin','jasa_pasang_kancing']) x;
  FOR i IN 1..2 LOOP
    v := (left(po,35)||i)::uuid; -- berurutan, supaya pcs 1-35 selalu milik WO pertama
    INSERT INTO public.production_order_variations(id,production_order_id,color,size,quantity,planned_quantity) VALUES (v,po,'Hitam',i::text,0,35);
    INSERT INTO public.work_orders(id,source_order_id,source_variation_id,work_code,product_note,brand,quantity,prod_status,invoice_status)
      VALUES (po||'-'||i,po,v,'WO-'||po||'-'||i,'PO/'||po,'Client Uji',0,'PROGRESS','NONE');
    INSERT INTO public.cutting_records(id,work_order_id,total_cutting,planned_quantity,locked,input_at,execution_date,execution_pic,evidence_path)
      VALUES (po||'-'||i,po||'-'||i,35,35,true,clock_timestamp(),current_date,'PIC Cutting Uji','uji/potong.jpg');
  END LOOP;
  INSERT INTO public.qr_product_batches(order_id,batch_code,product,quantity,cutting_manifest,issued_by)
    VALUES (po,'PO/'||po,'Baju Uji',70,public.qr_cutting_manifest(po),owner) RETURNING * INTO b;
  -- Nomor seri mengikuti urutan manifest, sama seperti penerbitan label.
  INSERT INTO public.qr_product_pieces(order_id,serial_no,work_order_id,variation_id)
    SELECT po,(m.ord-1)*35+n,m.item->>'workOrderId',(m.item->>'variationId')::uuid
      FROM jsonb_array_elements(b.cutting_manifest) WITH ORDINALITY m(item,ord), generate_series(1,35) n;
  SELECT array_agg(token ORDER BY serial_no) INTO pcs FROM public.qr_product_pieces WHERE order_id=po;
  INSERT INTO public.tailor_design_tests(id,tailor_id,tailor,design_key,product,brand,version,test_date,qty,note,submitted_by,status,photos)
    SELECT gen_random_uuid(),penjahit,'Penjahit Uji',d.keys[1],'Baju Uji','Client Uji',1,current_date,1,'',owner,'approved',ARRAY['uji/tes.jpg']
      FROM public.tailor_design_order_keys d WHERE d.oid=po;
  INSERT INTO public.planning_produksi(nama_penjahit,product,qty,bulan_target,status,approved_tailor_id,approved_order_id,approved_design_key)
    SELECT 'Penjahit Uji','Baju Uji',70,to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta','YYYY-MM'),'approved',penjahit,po,d.keys[1]
      FROM public.tailor_design_order_keys d WHERE d.oid=po;
  SET LOCAL session_replication_role = origin;

  PERFORM pg_temp.sebagai(owner);
  INSERT INTO public.qr_operator_batch_approvals(order_id,batch_issued_at) VALUES (po,b.issued_at);
  IF NOT EXISTS(SELECT FROM public.qr_operator_enrolled_orders WHERE order_id=po) THEN RAISE EXCEPTION 'GAGAL: batch tidak terdaftar QR'; END IF;

  FOR i IN 1..40 LOOP PERFORM pg_temp.jahit(owner,pcs[i],stiker); END LOOP;
  PERFORM pg_temp.cek('invoice batch QR sisa 30 dari 70 terbit',pg_temp.coba(format(
    'INSERT INTO public.invoices(auto_created,production_order_id,work_order_id,pcs_linked,order_price_id,unit_price,total_amount,invoice_code) VALUES (true,%L,%L,70,%L,800,56000,%L)',
    po,po||'-1',price,'INV-'||po)),NULL);

  -- Status tagihan boleh berubah, isi order tidak.
  PERFORM pg_temp.cek('pembayaran sebagian menandai semua WO',
    pg_temp.coba(format('UPDATE public.work_orders SET invoice_status=''PARTIAL_PAID'' WHERE source_order_id=%L',po),2),NULL);
  PERFORM pg_temp.cek('pelunasan menandai semua WO',
    pg_temp.coba(format('UPDATE public.work_orders SET invoice_status=''PAID'',prod_status=''INVOICED'' WHERE source_order_id=%L',po),2),NULL);
  FOR k IN SELECT * FROM (VALUES
    ('ubah qty WO','UPDATE public.work_orders SET quantity=70 WHERE id=%1$L',kunci),
    ('ubah kode WO','UPDATE public.work_orders SET work_code=''LAIN'' WHERE id=%1$L',kunci),
    ('pindah order bersama status','UPDATE public.work_orders SET invoice_status=''NONE'',source_order_id=NULL WHERE id=%1$L',kunci),
    ('hapus WO','DELETE FROM public.work_orders WHERE id=%1$L',kunci),
    ('tambah WO','INSERT INTO public.work_orders(id,source_order_id) VALUES (%1$L||''-baru'',%3$L)',kunci),
    ('finishing manual','INSERT INTO public.finishing_records(id,work_order_id,qty_finishing) VALUES (%1$L||''-manual'',%1$L,1)',kunci),
    ('jahit manual','INSERT INTO public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan)
      SELECT id||''-manual'',id,work_code,''Penjahit Uji'',1,(clock_timestamp() AT TIME ZONE ''Asia/Jakarta'')::date FROM public.work_orders WHERE id=%2$L',kunci),
    ('jahit manual melebihi cutting','INSERT INTO public.sewing_records(id,work_order_id,work_code,pic_penjahit,qty_selesai,tgl_laporan)
      SELECT id||''-manual'',id,work_code,''Penjahit Uji'',1,(clock_timestamp() AT TIME ZONE ''Asia/Jakarta'')::date FROM public.work_orders WHERE id=%1$L','PRODUCTION_QTY_EXCEEDED')
  ) AS t(kasus,perintah,harapan) LOOP
    PERFORM pg_temp.cek(k.kasus||' tetap ditolak',pg_temp.coba(format(k.perintah,po||'-1',po||'-2',po)),k.harapan);
  END LOOP;
  PERFORM pg_temp.cek('ubah cutting tetap ditolak',
    pg_temp.coba(format('UPDATE public.cutting_records SET total_cutting=36 WHERE id=%L',po||'-1')),'Cutting sudah ditagih dan tidak bisa diubah.');

  -- Pcs ke-41 belum dijahit ketika invoice lunas.
  PERFORM pg_temp.cek('cek produk sisa pcs',public.qr_operator_product_check('sewing',pcs[41])->>'status','ready');
  PERFORM pg_temp.cek('finishing sebelum dijahit',public.qr_operator_product_check('finishing',pcs[41])->>'status','sewing_required');
  PERFORM pg_temp.cek('target finishing sebelum dijahit',pg_temp.target(owner,'finishing',pcs[41],stiker,pic),'ditolak');
  PERFORM pg_temp.cek('target jahit sisa pcs',pg_temp.target(owner,'sewing',pcs[41],stiker),'sewing');
  PERFORM pg_temp.jahit(owner,pcs[41],stiker);
  PERFORM pg_temp.cek('target finishing sisa pcs',pg_temp.target(owner,'finishing',pcs[41],stiker,pic),'finishing');
  PERFORM pg_temp.cek('simpan finishing sisa pcs',pg_temp.coba(format('SELECT public.qr_operator_finish(%L,%L,%s)',pcs[41],stiker,pic)),NULL);
  PERFORM pg_temp.cek('catatan bertambah tepat satu per tahap',(SELECT
    (SELECT sum(qty_selesai) FROM public.sewing_records WHERE left(work_order_id,36)=po)||' jahit, '||
    (SELECT sum(qty_finishing) FROM public.finishing_records WHERE left(work_order_id,36)=po)||' finishing'),'41 jahit, 1 finishing');

  FOR k IN SELECT * FROM (VALUES (1,'sewing',NULL),(41,'sewing',NULL),(41,'finishing',pic)) AS t(n,tahap,petugas) LOOP
    PERFORM pg_temp.cek(format('pcs %s sudah tercatat di %s',k.n,k.tahap),
      public.qr_operator_product_check(k.tahap,pcs[k.n])->>'status','already_recorded');
    PERFORM pg_temp.cek(format('scan ulang pcs %s di %s ditolak',k.n,k.tahap),
      pg_temp.coba(format('SELECT public.qr_operator_pair(%L,%L,%L,%L)',k.tahap,pcs[k.n],stiker,k.petugas)),tolak);
  END LOOP;

  -- Perlindungan lain tetap berlaku sesudah lunas. Tiap perubahan dibatalkan lagi.
  PERFORM pg_temp.cek('akun tanpa hak stasiun ditolak',pg_temp.target(tanpa_hak,'sewing',pcs[42],stiker),'ditolak');
  FOR k IN SELECT * FROM (VALUES
    ('planning penjahit dicabut','UPDATE public.planning_produksi SET status=''draft'' WHERE approved_order_id=%1$L'),
    ('kelulusan penjahit dicabut','UPDATE public.tailor_design_tests SET status=''rejected'' WHERE tailor_id=%2$s'),
    ('harga tidak lengkap','DELETE FROM public.production_order_price_components WHERE component_key=''obras'' AND order_price_id=(SELECT id FROM public.production_order_prices WHERE production_order_id=%1$L)'),
    ('cutting beda dari manifest','UPDATE public.qr_product_batches SET cutting_manifest=jsonb_set(cutting_manifest,''{0,actual}'',''36'') WHERE order_id=%1$L'),
    ('order di luar Cutting dan Progress','ALTER TABLE public.production_orders DISABLE TRIGGER qr_operator_legacy_guard;
      UPDATE public.production_orders SET lifecycle_stage=''COMPLETED'' WHERE id=%1$L')
  ) AS t(kasus,perintah) LOOP
    BEGIN
      SET LOCAL session_replication_role = replica;
      EXECUTE format(k.perintah,po,penjahit);
      SET LOCAL session_replication_role = origin;
      hasil := pg_temp.target(owner,'sewing',pcs[42],stiker);
      RAISE EXCEPTION USING ERRCODE='ZX002';
    EXCEPTION WHEN SQLSTATE 'ZX002' THEN NULL;
    END;
    PERFORM pg_temp.cek(k.kasus,hasil,'ditolak');
  END LOOP;
  PERFORM pg_temp.cek('pcs yang sama lolos tanpa perubahan itu',pg_temp.target(owner,'sewing',pcs[42],stiker),'sewing');

  PERFORM public.qr_batch_preflight(b,true);
  RAISE NOTICE 'ok: label sisa pcs bisa dicetak ulang';

  -- Seluruh sisa bisa dihabiskan.
  FOR i IN 42..70 LOOP PERFORM pg_temp.jahit(owner,pcs[i],stiker); END LOOP;
  FOR i IN 1..70 LOOP
    CONTINUE WHEN i=41;
    PERFORM pg_temp.coba(format('SELECT public.qr_operator_finish(%L,%L,%s)',pcs[i],stiker,pic));
  END LOOP;
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM pg_temp.cek('sisa batch habis dicatat',(SELECT
    (SELECT sum(qty_selesai) FROM public.sewing_records WHERE left(work_order_id,36)=po)||' jahit, '||
    (SELECT sum(qty_finishing) FROM public.finishing_records WHERE left(work_order_id,36)=po)||' finishing'),'70 jahit, 70 finishing');

  RAISE EXCEPTION USING ERRCODE='ZX001';
EXCEPTION WHEN SQLSTATE 'ZX001' THEN
  RAISE NOTICE 'LOLOS invoice_qr_remaining';
END $test$;
