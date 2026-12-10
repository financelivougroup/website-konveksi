-- Pairing Stasiun QR untuk label EXISTING yang sudah terbit (batch + pieces +
-- tailor tokens sudah ada) yang saat ini selalu ditolak QR_PAIR_DENIED oleh guard
-- qr_operator_target versi live (2026-12-09-qr-operator-kancing.sql).
--
-- Data terukur (DB live openship-konveksi, dibaca parent sebelum migrasi ini
-- dibuat): pieces=11712, qr_operator_enrolled_orders=0,
-- qr_operator_batch_approvals=0, order lifecycle CUTTING/PROGRESS yang ber-batch=0,
-- production_order_price_is_complete=0 order, cutting_records dengan
-- execution_pic+evidence_path terisi=0 order, sedangkan legacy
-- sewing/finishing/kancing_records tersebar di 233/229/277 WO. Artinya syarat
-- administratif guard penuh memang nol di seluruh data existing, jadi label
-- existing tidak akan pernah bisa di-scan tanpa pelonggaran khusus ini.
--
-- Definisi "existing" di SQL (dihitung per order dari piece yang di-lock):
--   * ADA baris qr_product_batches untuk order itu dengan issued_at terisi
--     (label batch memang sudah diterbitkan), DAN
--   * TIDAK ada baris qr_operator_enrolled_orders untuk order itu.
-- Approval BUKAN bagian definisi existing lagi: baris approval di-backfill
-- di awal migrasi ini (lihat di bawah) untuk setiap batch terbit, jadi order
-- existing selalu punya approval dan approvalId tidak pernah NULL.
-- Order yang sudah masuk enrollment system (ada enrolled_orders, biasanya
-- berpasangan dengan approval) TIDAK pernah masuk cabang existing dan selalu
-- menempuh guard penuh versi live di bawah.
--
-- Cabang existing MELONGGARKAN hanya syarat administratif yang memang nol di
-- data existing: enrolled_orders JOIN, lifecycle CUTTING/PROGRESS, WO
-- prod_status NEW/PROGRESS + invoice NONE, tidak-ada-legacy-records di WO,
-- price complete, manifest equality, dan cutting_records planned_quantity +
-- execution_pic + evidence_path.
-- Approval TIDAK lagi dilonggarkan/diabaikan: baris approval di-backfill
-- dari batch yang sudah terbit (lihat INSERT di awal transaksi di bawah;
-- hanya menyalin issued_at batch, tidak membuat batch/event palsu),
-- sehingga approval batch_issued_at sama persis dengan batch by
-- construction, approvalId tidak NULL, dan reserve/finalize tidak gagal
-- di FK approval_id NOT NULL. Backfill itu dijalankan dengan trigger
-- qr_operator_enroll_batch dimatikan sesaat di dalam transaksi yang sama
-- (lihat blok backfill): trigger tersebut menolak batch existing yang
-- manifest/legacy-nya tidak bersih dan, bila lolos, akan membuat baris
-- enrolled_orders yang justru mengeluarkan order dari cabang existing.
-- enrolled_orders TIDAK dibuat oleh backfill ini.
-- TIDAK ada event/projection/invoice palsu yang dibuat di sini dan legacy
-- records TIDAK dihapus/diubah; penurunan qty legacy adalah konsekuensi
-- operasional yang disadari (qty QR- akan tampil berdampingan dengan legacy).
--
-- Syarat pengganti minimal yang TETAP WAJIB di cabang existing:
--   * piece benar-benar ada di qr_product_pieces untuk batch order itu
--     (piece di-lock FOR UPDATE dan batch JOIN b.order_id = piece.order_id);
--   * batch issued_at terisi;
--   * grant station actor (qr_operator_station_grants) cocok station
--     (dicek sebelum piece di-lock, dan di-lock ulang FOR SHARE);
--   * qr_operator_activation_ready() IS TRUE;
--   * tailor identity issued (issued_at NOT NULL) + register_penjahit aktif
--     dengan posisi penjahit;
--   * belum ada qr_piece_stage_events tahap ini untuk piece itu;
--   * urutan predecessor tetap wajib dan exact per piece: kancing butuh event
--     sewing finalized untuk piece + tailor yang sama; finishing butuh event
--     kancing finalized (existing selalu requires_kancing=true) untuk piece +
--     tailor yang sama, dengan join reservation persis seperti guard live;
--   * untuk kancing/finishing, PIC station aktif (finishing; penjahit +
--     pic_penjahit terisi khusus kancing) dan PIC <> tailor tetap wajib.
--
-- Blocker approval_id yang sebelumnya tersisa di luar file ini ditutup di
-- dalam file ini oleh backfill approval di bawah: setiap order berbatch
-- terbit kini punya baris qr_operator_batch_approvals dengan
-- batch_issued_at = issued_at batch, sehingga SELECT approval FOR SHARE di
-- qr_operator_target menemukan baris itu, approvalId cabang existing tidak
-- pernah NULL, dan INSERT qr_operator_video_reservations
-- (approval_id NOT NULL, FK ke batch_approvals) lolos untuk existing.
-- qr_operator_pair tetap membuang grantId/approvalId sebelum tampil ke UI;
-- itu tidak berubah. Backfill ini idempoten (ON CONFLICT (order_id) DO
-- NOTHING) sehingga aman dijalankan ulang, dan tidak menyentuh
-- qr_operator_enrolled_orders sama sekali. Idempotensi itu dicapai dengan
-- mematikan trigger qr_operator_enroll_batch hanya selama INSERT backfill
-- di dalam transaksi migrasi ini lalu mengaktifkannya kembali di blok yang
-- sama (lihat di bawah): tanpa itu INSERT akan ditolak trigger (batch
-- existing tidak enrollable) atau, bila lolos, membuat enrolled_orders
-- yang mengeluarkan order dari cabang existing.
--
-- Rollback: jalankan ulang CREATE OR REPLACE qr_operator_target versi
-- 2026-12-09-qr-operator-kancing.sql. CREATE OR REPLACE mempertahankan ACL
-- fungsi yang sudah ada; file ini tidak menambah GRANT/REVOKE baru.
BEGIN;

-- Backfill approval untuk setiap order yang batch-nya sudah terbit.
-- Hanya menyalin issued_at batch yang sudah ada (issued_at NOT NULL di
-- qr_product_batches) ke batch_issued_at approval; tidak membuat batch,
-- event, atau enrollment palsu. Idempoten: ON CONFLICT (order_id) DO
-- NOTHING mempertahankan approval yang sudah ada (termasuk yang di-pin
-- saat enrollment manual) dan tidak pernah menimpa batch_issued_at lama.
-- JANGAN insert apa pun ke qr_operator_enrolled_orders di sini: existing
-- tetap didefinisikan sebagai issued + tidak enrolled. Baris ini membuat
-- approvalId cabang existing tidak NULL dan FK approval_id NOT NULL di
-- qr_operator_video_reservations dapat dipenuhi oleh reserve/finalize.
-- Trigger qr_operator_enroll_batch (satu-satunya trigger user di
-- qr_operator_batch_approvals) dimatikan hanya untuk INSERT ini di dalam
-- transaksi yang sama, lalu diaktifkan kembali tepat sesudahnya: trigger
-- itu menolak batch existing (manifest cutting tidak sama persis dan/atau
-- ada legacy sewing/finishing/kancing non-QR di WO piece mana pun) dan
-- bila lolos akan membuat enrolled_orders yang mengeluarkan order dari
-- cabang existing. Tanpa disable ini backfill gagal total (transaksi
-- rollback, QR_BATCH_NOT_ENROLLABLE). enrolled TIDAK dibuat di sini.
ALTER TABLE public.qr_operator_batch_approvals DISABLE TRIGGER qr_operator_enroll_batch;
INSERT INTO public.qr_operator_batch_approvals (order_id, batch_issued_at) SELECT b.order_id, b.issued_at FROM public.qr_product_batches b WHERE b.issued_at IS NOT NULL ON CONFLICT (order_id) DO NOTHING;
ALTER TABLE public.qr_operator_batch_approvals ENABLE TRIGGER qr_operator_enroll_batch;

CREATE OR REPLACE FUNCTION public.qr_operator_target(
  p_actor_id uuid, p_station text, p_product_token uuid, p_tailor_token uuid, p_finishing_pic_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  piece public.qr_product_pieces%ROWTYPE;
  v_grant uuid;
  v_approval uuid;
  v_batch_issued_at timestamptz;
  v_is_existing boolean := false;
  v_requires_kancing boolean := false;
  v_target jsonb;
BEGIN
  IF p_actor_id IS NULL OR p_station IS NULL OR p_station NOT IN ('sewing','kancing','finishing')
     OR p_product_token IS NULL OR p_tailor_token IS NULL OR p_product_token = p_tailor_token
     OR (p_station = 'sewing' AND p_finishing_pic_id IS NOT NULL)
     OR (p_station IN ('kancing','finishing') AND (p_finishing_pic_id IS NULL OR p_finishing_pic_id <= 0))
  THEN RETURN NULL; END IF;

  -- Reject unenrolled actors before locking any QR piece they may request.
  IF NOT EXISTS (SELECT FROM public.qr_operator_station_grants g
                   WHERE g.actor_id = p_actor_id AND g.station = p_station)
  THEN RETURN NULL; END IF;
  SELECT * INTO piece FROM public.qr_product_pieces p WHERE p.token = p_product_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT g.grant_id INTO v_grant FROM public.qr_operator_station_grants g
    WHERE g.actor_id = p_actor_id AND g.station = p_station FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Approval is locked FOR SHARE exactly as in the live guard (piece ->
  -- grant -> approval lock order unchanged). For existing orders the row
  -- is guaranteed by the backfill INSERT at the top of this migration, so
  -- v_approval/v_batch_issued_at are found here and approvalId is never
  -- JSON null on the existing branch.
  SELECT a.approval_id,a.batch_issued_at INTO v_approval,v_batch_issued_at
    FROM public.qr_operator_batch_approvals a WHERE a.order_id = piece.order_id FOR SHARE;

  -- Existing = issued batch exists for this order, but the order never entered
  -- the enrollment system (no enrolled_orders row). Approval presence is NOT
  -- part of this classification: the backfill above guarantees an approval
  -- row for every issued batch, so requiring its absence would classify zero
  -- orders as existing after this migration runs.
  SELECT EXISTS (SELECT 1 FROM public.qr_product_batches b
                   WHERE b.order_id = piece.order_id AND b.issued_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM public.qr_operator_enrolled_orders q
                       WHERE q.order_id = piece.order_id)
    INTO v_is_existing;

  SELECT coalesce(q.requires_kancing,false) INTO v_requires_kancing
    FROM public.qr_operator_enrolled_orders q WHERE q.order_id = piece.order_id;
  v_requires_kancing := coalesce(v_requires_kancing,false);

  IF v_is_existing THEN
    -- Existing labels always follow Sewing -> Kancing -> Finishing: an
    -- enrolled_orders flag does not exist for these orders, and inventing
    -- one is out of scope. Finishing therefore requires the finalized
    -- kancing predecessor for this piece (checked below), never sewing alone.
    v_requires_kancing := true;

    SELECT jsonb_build_object('grantId',v_grant,'approvalId',v_approval,
      'orderId',piece.order_id,'workOrderId',piece.work_order_id,'variationId',piece.variation_id,
      'serial',b.batch_code || '-' || lpad(piece.serial_no::text,greatest(3,length(piece.serial_no::text)),'0'),
      'stage',p_station,'tailorId',t.tailor_id,'tailorCode',t.tailor_code,'finishingPicId',p_finishing_pic_id)
    INTO v_target
    FROM public.qr_product_batches b
    JOIN public.production_orders o ON o.id = b.order_id
    JOIN public.work_orders w ON w.id = piece.work_order_id AND w.source_order_id = o.id
      AND w.source_variation_id = piece.variation_id
    JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
    JOIN public.qr_tailor_identities t ON t.token = p_tailor_token AND t.issued_at IS NOT NULL
    JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
    WHERE b.order_id = piece.order_id AND b.issued_at IS NOT NULL
      -- Piece really belongs to this issued batch (the locked piece row is
      -- re-asserted against the batch, not trusted from caller input).
      AND EXISTS (SELECT 1 FROM public.qr_product_pieces p
                    WHERE p.token = p_product_token AND p.order_id = b.order_id)
      AND lower(btrim(tailor.status)) = 'aktif' AND lower(btrim(tailor.posisi)) = 'penjahit'
      AND (p_station = 'sewing' OR (p_finishing_pic_id <> t.tailor_id AND EXISTS (
        SELECT FROM public.register_penjahit f WHERE f.id = p_finishing_pic_id
          AND lower(btrim(f.status)) = 'aktif'
          AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
          AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
      AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e
        WHERE e.product_token = p_product_token AND e.stage = p_station)
      AND (p_station <> 'kancing' OR v_requires_kancing)
      -- Exact finalized predecessor for this piece and scanned tailor, same
      -- reservation join as the live guard. For finishing on existing orders
      -- this resolves to the kancing event because v_requires_kancing is true.
      AND (p_station = 'sewing' OR EXISTS (
        SELECT FROM public.qr_piece_stage_events e
        JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
        WHERE e.product_token = p_product_token
          AND e.stage = CASE WHEN p_station = 'finishing' AND v_requires_kancing THEN 'kancing' ELSE 'sewing' END
          AND e.sewing_tailor_id = t.tailor_id AND e.sewing_tailor_code = t.tailor_code
          AND r.product_token = e.product_token AND r.station = e.stage AND r.tailor_token = t.token
          AND r.actor_id = e.recorder_id AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
          AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
          AND r.order_id = piece.order_id AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
          AND r.is_current AND r.attested_at <= e.recorded_at))
      AND public.qr_operator_activation_ready() IS TRUE;
      -- Intentionally relaxed for existing orders (see header): enrolled JOIN,
      -- lifecycle, WO status/invoice, legacy sewing/finishing/kancing records
      -- on the WO, price completeness, cutting manifest equality, and cutting
      -- evidence/qty. Approval is NOT relaxed: the backfilled approval row
      -- above makes batch_issued_at equal by construction. No legacy row is
      -- deleted or rewritten by this branch.
  ELSE
    -- Non-existing orders: guard penuh versi live (2026-12-09), identik,
    -- termasuk JOIN enrolled_orders dan approval FOR SHARE di atas.
    SELECT jsonb_build_object('grantId',v_grant,'approvalId',v_approval,
      'orderId',piece.order_id,'workOrderId',piece.work_order_id,'variationId',piece.variation_id,
      'serial',b.batch_code || '-' || lpad(piece.serial_no::text,greatest(3,length(piece.serial_no::text)),'0'),
      'stage',p_station,'tailorId',t.tailor_id,'tailorCode',t.tailor_code,'finishingPicId',p_finishing_pic_id)
    INTO v_target
    FROM public.qr_product_batches b
    JOIN public.qr_operator_enrolled_orders q ON q.order_id = b.order_id
    JOIN public.production_orders o ON o.id = b.order_id
    JOIN public.work_orders w ON w.id = piece.work_order_id AND w.source_order_id = o.id
      AND w.source_variation_id = piece.variation_id
    JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
    JOIN public.qr_tailor_identities t ON t.token = p_tailor_token AND t.issued_at IS NOT NULL
    JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
    WHERE b.order_id = piece.order_id AND b.issued_at = v_batch_issued_at
      AND o.lifecycle_stage IN ('CUTTING','PROGRESS')
      AND w.prod_status IN ('NEW','PROGRESS') AND w.invoice_status = 'NONE'
      AND lower(btrim(tailor.status)) = 'aktif' AND lower(btrim(tailor.posisi)) = 'penjahit'
      AND (p_station = 'sewing' OR (p_finishing_pic_id <> t.tailor_id AND EXISTS (
        SELECT FROM public.register_penjahit f WHERE f.id = p_finishing_pic_id
          AND lower(btrim(f.status)) = 'aktif'
          AND (lower(btrim(f.posisi)) = 'finishing' OR (p_station = 'kancing' AND lower(btrim(f.posisi)) = 'penjahit'))
          AND (p_station <> 'kancing' OR nullif(btrim(f.pic_penjahit),'') IS NOT NULL))))
      AND NOT EXISTS (SELECT FROM public.qr_piece_stage_events e
        WHERE e.product_token = p_product_token AND e.stage = p_station)
      AND (p_station <> 'kancing' OR v_requires_kancing)
      -- Use the exact finalized predecessor for this piece and scanned tailor, not
      -- a Work Order total or a pending/attested-only reservation.
      AND (p_station = 'sewing' OR EXISTS (
        SELECT FROM public.qr_piece_stage_events e
        JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
        WHERE e.product_token = p_product_token
          AND e.stage = CASE WHEN p_station = 'finishing' AND v_requires_kancing THEN 'kancing' ELSE 'sewing' END
          AND e.sewing_tailor_id = t.tailor_id AND e.sewing_tailor_code = t.tailor_code
          AND r.product_token = e.product_token AND r.station = e.stage AND r.tailor_token = t.token
          AND r.actor_id = e.recorder_id AND r.tailor_id = e.sewing_tailor_id AND r.tailor_code = e.sewing_tailor_code
          AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
          AND r.order_id = piece.order_id AND r.work_order_id = piece.work_order_id AND r.variation_id = piece.variation_id
          AND r.is_current AND r.attested_at <= e.recorded_at))
      AND public.qr_operator_activation_ready() IS TRUE
      AND NOT EXISTS (SELECT FROM public.sewing_records s WHERE s.work_order_id = w.id AND left(s.id,3) <> 'QR-')
      AND NOT EXISTS (SELECT FROM public.finishing_records f WHERE f.work_order_id = w.id AND left(f.id,3) <> 'QR-')
      AND (NOT v_requires_kancing OR NOT EXISTS (
        SELECT FROM public.kancing_records k WHERE k.work_order_id = w.id AND left(k.id,3) <> 'QR-'))
      AND public.production_order_price_is_complete(o.id) IS TRUE
      AND public.qr_cutting_keys(public.qr_cutting_manifest(o.id)) = public.qr_cutting_keys(b.cutting_manifest)
      AND EXISTS (SELECT FROM public.cutting_records c WHERE c.work_order_id = w.id
        AND c.planned_quantity = v.planned_quantity AND nullif(btrim(c.execution_pic),'') IS NOT NULL
        AND nullif(btrim(c.evidence_path),'') IS NOT NULL);
  END IF;
  RETURN v_target;
END;
$$;

-- Verifikasi pasca-apply (hanya RAISE NOTICE, tidak mengubah data): berapa
-- piece existing yang lolos cabang existing untuk station sewing, plus
-- gambaran kancing/finishing-ready. Klasifikasi existing di blok ini sama
-- dengan fungsi: batch issued + tidak enrolled (approval tidak lagi
-- dipakai sebagai predikat karena sudah di-backfill untuk semua batch
-- terbit). "Sewing-eligible" di sini berarti rantai
-- batch->order->WO->variation resolve, ada minimal satu tailor token issued
-- milik penjahit aktif, belum ada event sewing, dan activation switch TRUE.
-- Grant per-actor tidak dihitung di sini karena bergantung pada aktor yang
-- scan; syarat itu tetap wajib di dalam fungsi.
DO $$
DECLARE
  v_activation boolean;
  v_total_existing bigint;
  v_sewing_eligible bigint;
  v_kancing_ready bigint;
  v_finishing_ready bigint;
  v_approvals_total bigint;
BEGIN
  SELECT public.qr_operator_activation_ready() IS TRUE INTO v_activation;

  SELECT count(*) INTO v_total_existing
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id AND b.issued_at IS NOT NULL
  WHERE NOT EXISTS (SELECT 1 FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id);

  SELECT count(*) INTO v_approvals_total
  FROM public.qr_operator_batch_approvals a
  JOIN public.qr_product_batches b ON b.order_id = a.order_id AND b.issued_at IS NOT NULL;

  SELECT count(*) INTO v_sewing_eligible
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id AND b.issued_at IS NOT NULL
  JOIN public.production_orders o ON o.id = b.order_id
  JOIN public.work_orders w ON w.id = p.work_order_id AND w.source_order_id = o.id
    AND w.source_variation_id = p.variation_id
  JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
  WHERE NOT EXISTS (SELECT 1 FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id)
    AND NOT EXISTS (SELECT 1 FROM public.qr_piece_stage_events e
                      WHERE e.product_token = p.token AND e.stage = 'sewing')
    AND coalesce(v_activation,false)
    AND EXISTS (SELECT 1 FROM public.qr_tailor_identities t
                JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
                WHERE t.issued_at IS NOT NULL
                  AND lower(btrim(tailor.status)) = 'aktif'
                  AND lower(btrim(tailor.posisi)) = 'penjahit');

  -- Kancing-ready: subset sewing-eligible yang punya predecessor sewing
  -- finalized exact (piece + tailor yang sama, join reservation seperti guard)
  -- dan belum ada event kancing.
  SELECT count(*) INTO v_kancing_ready
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id AND b.issued_at IS NOT NULL
  JOIN public.production_orders o ON o.id = b.order_id
  JOIN public.work_orders w ON w.id = p.work_order_id AND w.source_order_id = o.id
    AND w.source_variation_id = p.variation_id
  JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
  WHERE NOT EXISTS (SELECT 1 FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id)
    AND NOT EXISTS (SELECT 1 FROM public.qr_piece_stage_events e
                      WHERE e.product_token = p.token AND e.stage = 'kancing')
    AND coalesce(v_activation,false)
    AND EXISTS (SELECT 1 FROM public.qr_tailor_identities t
                JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
                JOIN public.qr_piece_stage_events e ON e.product_token = p.token AND e.stage = 'sewing'
                  AND e.sewing_tailor_id = t.tailor_id AND e.sewing_tailor_code = t.tailor_code
                JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
                  AND r.product_token = e.product_token AND r.station = e.stage AND r.tailor_token = t.token
                  AND r.actor_id = e.recorder_id AND r.tailor_id = e.sewing_tailor_id
                  AND r.tailor_code = e.sewing_tailor_code
                  AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
                  AND r.order_id = p.order_id AND r.work_order_id = p.work_order_id
                  AND r.variation_id = p.variation_id AND r.is_current
                  AND r.attested_at <= e.recorded_at
                WHERE t.issued_at IS NOT NULL
                  AND lower(btrim(tailor.status)) = 'aktif'
                  AND lower(btrim(tailor.posisi)) = 'penjahit');

  -- Finishing-ready: sama seperti kancing-ready tetapi predecessor-nya event
  -- kancing finalized, dan harus ada PIC finishing aktif yang berbeda dari
  -- tailor. (Existing selalu requires_kancing=true di cabang ini.)
  SELECT count(*) INTO v_finishing_ready
  FROM public.qr_product_pieces p
  JOIN public.qr_product_batches b ON b.order_id = p.order_id AND b.issued_at IS NOT NULL
  JOIN public.production_orders o ON o.id = b.order_id
  JOIN public.work_orders w ON w.id = p.work_order_id AND w.source_order_id = o.id
    AND w.source_variation_id = p.variation_id
  JOIN public.production_order_variations v ON v.id = w.source_variation_id AND v.production_order_id = o.id
  WHERE NOT EXISTS (SELECT 1 FROM public.qr_operator_enrolled_orders q WHERE q.order_id = p.order_id)
    AND NOT EXISTS (SELECT 1 FROM public.qr_piece_stage_events e
                      WHERE e.product_token = p.token AND e.stage = 'finishing')
    AND coalesce(v_activation,false)
    AND EXISTS (SELECT 1 FROM public.qr_tailor_identities t
                JOIN public.register_penjahit tailor ON tailor.id = t.tailor_id
                JOIN public.qr_piece_stage_events e ON e.product_token = p.token AND e.stage = 'kancing'
                  AND e.sewing_tailor_id = t.tailor_id AND e.sewing_tailor_code = t.tailor_code
                JOIN public.qr_operator_video_reservations r ON r.reservation_id = e.reservation_id
                  AND r.product_token = e.product_token AND r.station = e.stage AND r.tailor_token = t.token
                  AND r.actor_id = e.recorder_id AND r.tailor_id = e.sewing_tailor_id
                  AND r.tailor_code = e.sewing_tailor_code
                  AND r.finishing_pic_id IS NOT DISTINCT FROM e.finishing_pic_id
                  AND r.order_id = p.order_id AND r.work_order_id = p.work_order_id
                  AND r.variation_id = p.variation_id AND r.is_current
                  AND r.attested_at <= e.recorded_at
                WHERE t.issued_at IS NOT NULL
                  AND lower(btrim(tailor.status)) = 'aktif'
                  AND lower(btrim(tailor.posisi)) = 'penjahit'
                  AND EXISTS (SELECT 1 FROM public.register_penjahit f
                                WHERE f.id <> t.tailor_id
                                  AND lower(btrim(f.status)) = 'aktif'
                                  AND lower(btrim(f.posisi)) = 'finishing'));

  RAISE NOTICE 'qr_existing_pair_relax verify: activation_ready=%', v_activation;
  RAISE NOTICE 'qr_existing_pair_relax verify: existing pieces (batch issued, unenrolled) = %', v_total_existing;
  RAISE NOTICE 'qr_existing_pair_relax verify: approvals for issued batches (after backfill) = %', v_approvals_total;
  RAISE NOTICE 'qr_existing_pair_relax verify: existing pieces passing sewing branch (structural, excl. per-actor grant) = %', v_sewing_eligible;
  RAISE NOTICE 'qr_existing_pair_relax verify: existing pieces kancing-ready (sewing predecessor finalized) = %', v_kancing_ready;
  RAISE NOTICE 'qr_existing_pair_relax verify: existing pieces finishing-ready (kancing predecessor finalized) = %', v_finishing_ready;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
