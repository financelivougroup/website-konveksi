-- Invoice satu Kode Produksi dihitung dari catatan tahap, bukan dari qty POS yang tidak pernah
-- terisi untuk order baru. Boleh terbit dengan sisa jahit paling banyak 30 pcs, dan sisa itu
-- tetap bisa dicatat sesudah invoice terbit atau lunas.
-- Batas 30 dan 60 kembar dengan src/lib/invoiceGrouping.ts: ubah keduanya bersamaan.
-- Di live jalankan sebagai supabase_admin, karena sebagian fungsi QR miliknya.

CREATE OR REPLACE FUNCTION public.production_invoice_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
 p text:=NEW.production_order_id; po public.production_orders%rowtype; rate integer;
 n int; pcs bigint; unsewn bigint; ok boolean;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.production_order_id,NEW.work_order_id,NEW.auto_created) IS DISTINCT FROM
     (OLD.production_order_id,OLD.work_order_id,OLD.auto_created) THEN
   RAISE EXCEPTION 'INVOICE_LINK_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF p IS NULL AND NEW.work_order_id IS NULL AND NEW.auto_created IS NOT TRUE THEN RETURN NEW; END IF;
 IF NEW.work_order_id IS NULL OR p IS NULL THEN RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514'; END IF;
 SELECT * INTO po FROM public.production_orders WHERE id=p FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514'; END IF;
 -- Same WO lock as production_quantity_guard, in deterministic order.
 PERFORM FROM public.production_order_variations WHERE production_order_id=p ORDER BY id FOR SHARE;
 PERFORM FROM public.work_orders WHERE source_order_id=p ORDER BY id FOR NO KEY UPDATE;
 IF EXISTS(SELECT FROM public.invoices i LEFT JOIN public.work_orders w ON w.id=i.work_order_id
    WHERE i.production_order_id=p OR w.source_order_id=p OR
      (i.production_order_id IS NULL AND i.work_order_id IS NULL AND
       nullif(lower(btrim(i.work_code)),'')=lower(btrim(po.client_production_code)) AND
       nullif(lower(btrim(i.client_production_code)),'')=lower(btrim(po.product_note)))) THEN
  RAISE EXCEPTION 'INVOICE_ALREADY_EXISTS' USING ERRCODE='23505';
 END IF;
 SELECT total_per_piece INTO rate FROM public.production_order_prices
   WHERE production_order_id=p AND id=NEW.order_price_id FOR SHARE;
 IF rate IS NULL OR NOT public.production_order_price_is_complete(p)
   OR NEW.unit_price IS DISTINCT FROM rate OR NOT EXISTS(
      SELECT FROM public.work_orders WHERE id=NEW.work_order_id AND source_order_id=p) THEN
   RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514';
 END IF;
 -- Urutan tahap diperiksa per WO, supaya kelebihan satu variasi tidak menutupi kekurangan variasi lain.
 WITH progress AS (
  SELECT w.source_variation_id,
    coalesce((SELECT sum(total_cutting) FROM public.cutting_records WHERE work_order_id=w.id),0) c,
    coalesce((SELECT sum(qty_selesai) FROM public.sewing_records WHERE work_order_id=w.id),0) s,
    coalesce((SELECT sum(qty_finishing) FROM public.finishing_records WHERE work_order_id=w.id),0) f
  FROM public.work_orders w WHERE w.source_order_id=p
 ) SELECT count(*),sum(c),sum(c-s),bool_and(c>0 AND c>=s AND s>=f AND EXISTS(
    SELECT FROM public.production_order_variations v WHERE v.production_order_id=p AND v.id=progress.source_variation_id))
   AND count(DISTINCT source_variation_id)=count(*) INTO n,pcs,unsewn,ok FROM progress;
 IF ok IS NOT TRUE OR n<>(SELECT count(*) FROM public.production_order_variations WHERE production_order_id=p)
   OR NOT (unsewn=0 OR (unsewn<=30 AND pcs>60)) THEN
    RAISE EXCEPTION 'INVOICE_PRODUCTION_INCOMPLETE' USING ERRCODE='23514';
 END IF;
 IF NEW.pcs_linked IS DISTINCT FROM pcs OR NEW.total_amount IS DISTINCT FROM pcs*rate THEN
   RAISE EXCEPTION 'INVOICE_ORDER_MISMATCH' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- Total cutting menjadi dasar tagihan. Order non-QR masih bisa mengubahnya langsung dari browser.
CREATE OR REPLACE FUNCTION public.production_cutting_billed_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE w text; po text;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.work_order_id,NEW.total_cutting) IS NOT DISTINCT FROM (OLD.work_order_id,OLD.total_cutting) THEN
  RETURN NULL;
 END IF;
 w:=CASE WHEN TG_OP='DELETE' THEN OLD.work_order_id ELSE NEW.work_order_id END;
 -- Kunci WO yang sama dengan production_invoice_guard, jadi invoice yang sedang terbit ikut terlihat.
 SELECT source_order_id INTO po FROM public.work_orders WHERE id=w FOR NO KEY UPDATE;
 IF EXISTS(SELECT FROM public.invoices i LEFT JOIN public.work_orders x ON x.id=i.work_order_id
    WHERE i.work_order_id=w OR i.production_order_id=po OR x.source_order_id=po) THEN
  RAISE EXCEPTION 'Cutting sudah ditagih dan tidak bisa diubah.' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
DO $owner$
BEGIN
  EXECUTE format('ALTER FUNCTION public.production_cutting_billed_guard() OWNER TO %s',
    (SELECT proowner::regrole FROM pg_proc WHERE oid='public.production_invoice_guard()'::regprocedure));
END $owner$;
REVOKE ALL ON FUNCTION public.production_cutting_billed_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER production_cutting_billed AFTER INSERT OR UPDATE OR DELETE ON public.cutting_records
  FOR EACH ROW EXECUTE FUNCTION public.production_cutting_billed_guard();

-- Isi fungsi berikut berbeda antara live dan dev, jadi diubah di tempat tanpa mengganti pemilik
-- atau hak aksesnya. Anchor yang tidak tepat satu berarti isinya sudah berubah: berhenti.
DO $patch$
DECLARE
  edit record;
  fn regprocedure;
  def text;
  hits int;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('public.qr_operator_target(uuid,text,uuid,uuid,integer)',
     $old$AND w.prod_status IN ('NEW','PROGRESS') AND w.invoice_status = 'NONE'$old$,
     $new$/* WO yang sudah ditagih masih bisa punya sisa pcs. */$new$),

    ('public.qr_operator_product_check(text,uuid)',
     $old$ AND w.prod_status IN ('NEW','PROGRESS')
      AND w.invoice_status = 'NONE'$old$,
     $new$
      /* WO yang sudah ditagih masih bisa punya sisa pcs. */$new$),

    ('public.qr_batch_preflight(public.qr_product_batches,boolean)',
     $old$(w.prod_status in ('NEW','PROGRESS') and w.invoice_status='NONE') is not true
        or (b.owner_activation_candidate$old$,
     $new$/* WO yang sudah ditagih masih bisa punya sisa pcs. */
        (b.owner_activation_candidate$new$),

    ('public.qr_operator_guard_legacy()',
     $old$  END CASE;$old$,
     $new$  END CASE;
  -- Status tagihan bukan identitas pcs, jadi order QR tetap bisa ditagih dan dilunasi.
  IF TG_TABLE_NAME = 'work_orders' AND TG_OP = 'UPDATE'
    AND old_row - ARRAY['prod_status','invoice_status'] = new_row - ARRAY['prod_status','invoice_status']
  THEN RETURN NULL; END IF;$new$),

    -- Hanya ada di dev, dan masih menolak invoice berdasarkan qty POS.
    ('public.permanent_delete_writer_guard()',
     $old$  -- Recheck physical completion, not a stale browser's FINISHED snapshot.
  IF TG_OP='INSERT' AND NEW.auto_created AND EXISTS(SELECT FROM public.work_orders wo WHERE wo.source_order_id=v_po AND (
    wo.quantity<=0 OR coalesce((SELECT total_cutting FROM public.cutting_records WHERE work_order_id=wo.id ORDER BY input_at DESC LIMIT 1),0)<=0
    OR coalesce((SELECT sum(qty_selesai) FROM public.sewing_records WHERE work_order_id=wo.id),0)<wo.quantity
    OR coalesce((SELECT sum(qty_finishing) FROM public.finishing_records WHERE work_order_id=wo.id),0)<wo.quantity
  )) THEN RAISE EXCEPTION 'INVOICE_PROGRESS_CHANGED'; END IF;$old$,
     $new$  -- Kelengkapan produksi diperiksa production_invoice_guard.$new$)
  ) AS edits(signature, anchor, replacement)
  LOOP
    fn := to_regprocedure(edit.signature);
    IF fn IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(fn);
    IF strpos(def, edit.replacement) > 0 THEN CONTINUE; END IF;
    hits := (length(def) - length(replace(def, edit.anchor, ''))) / length(edit.anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'Anchor % ditemukan % kali, seharusnya 1', fn, hits; END IF;
    EXECUTE replace(def, edit.anchor, edit.replacement);
  END LOOP;
END $patch$;
