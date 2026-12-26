-- DEV only. Run after 163000 + 170000 + 173000 in a rollback transaction via MCP.
do $test$
declare
  oid text;
  variation uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
  price uuid := gen_random_uuid();
  issuer uuid;
  receipt jsonb;
  page jsonb;
  fault text;
begin
  if current_database()<>'konveksi_local' then raise exception 'DEV only'; end if;
  alter sequence public.production_lifecycle_events_id_seq restart with 100000000;
  if exists(select from unnest(array['anon','authenticated','service_role']) r
    where has_function_privilege(r,'public.qr_batch_preflight(public.qr_product_batches,boolean)','execute'))
    then raise exception 'exposed validator'; end if;
  select id into strict issuer from public.profiles where role='owner' limit 1;
  perform set_config('request.jwt.claim.sub',issuer::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',issuer,'role','authenticated')::text,true);
  select b.order_id into strict oid from public.qr_product_batches b
    join public.qr_operator_batch_approvals a on a.order_id=b.order_id and a.batch_issued_at=b.issued_at
    where not exists(select from public.qr_operator_enrolled_orders e where e.order_id=b.order_id)
    order by b.quantity desc limit 1;
  set local role authenticated;
  page := public.qr_product_labels_get(oid,0,1);
  if jsonb_array_length(page->'labels') is distinct from 1 then raise exception 'legacy refused'; end if;
  reset role;
  oid := 'qr-dummy-'||gen_random_uuid();
  insert into public.production_orders(id,product,brand,product_id,lifecycle_stage,status)
    select oid,'DUMMY QR preflight',o.brand,o.product_id,'CUTTING','PULLED' from public.production_orders o
      cross join lateral public.production_code_product(o.brand,o.product_id,null,current_date) n
      where n.p is not null limit 1;
  insert into public.production_order_prices(id,production_order_id,total_per_piece) values(price,oid,8);
  insert into public.production_order_price_components(order_price_id,component_key,label,amount_per_piece)
    select price,k,k,1 from unnest(array['finishing','jahit','jasa_pasang_kancing','margin','material_basic','obras','operational','potong']) k;
  insert into public.production_order_variations(id,production_order_id,planned_quantity,quantity,color,size)
    values(variation,oid,2,2,'Dummy','M'),(second_id,oid,1,1,'Dummy','L');
  insert into public.work_orders(id,source_order_id,source_variation_id,prod_status,invoice_status,work_code)
    values(oid,oid,variation,'NEW','NONE',oid),(oid||'-2',oid,second_id,'NEW','NONE',oid||'-2');
  insert into public.cutting_records(id,work_order_id,planned_quantity,total_cutting,locked,input_at,execution_date,execution_pic,evidence_path)
    values(oid,oid,2,2,true,now(),current_date,'Dummy','dummy/qr-test/proof'),
          (oid||'-2',oid||'-2',1,1,true,now(),current_date,'Dummy','dummy/qr-test/proof');
  set local role authenticated;
  receipt := public.qr_product_labels_issue(oid);
  if receipt->>'quantity' is distinct from '3' or receipt ? 'labels' then raise exception 'invalid receipt'; end if;
  begin
    perform public.qr_product_labels_get(oid,0,1);
    raise exception 'premature print';
  exception when raise_exception then if sqlerrm<>'QR_BATCH_PENDING_PROGRESS' then raise; end if; end;
  reset role;
  if exists(select from public.qr_operator_batch_approvals where order_id=oid) then raise exception 'early approval'; end if;
  set local role authenticated;
  perform public.production_cutting_submit(oid,gen_random_uuid(),null);
  page := public.qr_product_labels_get(oid,1,1);
  if page->>'nextAfterSerialNo' is distinct from '2' or public.qr_product_labels_issue(oid) is distinct from receipt
    then raise exception 'invalid retry or page'; end if;
  reset role;
  foreach fault in array array['missing','distribution','wrong WO','serial gap'] loop
    begin
      case fault
        when 'missing' then update public.qr_product_batches set quantity=4 where order_id=oid;
        when 'distribution' then
          update public.qr_product_pieces p set (work_order_id,variation_id)=(
            select work_order_id,variation_id from public.qr_product_pieces where order_id=oid and serial_no=1)
            where p.order_id=oid and p.serial_no=3;
        when 'wrong WO' then update public.qr_product_pieces set work_order_id='wrong' where order_id=oid and serial_no=3;
        when 'serial gap' then update public.qr_product_pieces set serial_no=4 where order_id=oid and serial_no=3;
      end case;
      set local role authenticated;
      begin
        perform public.qr_product_labels_get(oid,0,1);
        raise exception 'page missed %',fault;
      exception when raise_exception then if sqlerrm<>'QR_BATCH_INTEGRITY_FAILED' then raise; end if; end;
      perform public.qr_product_labels_issue(oid);
      raise exception 'retry missed %',fault;
    exception when raise_exception then if sqlerrm<>'QR_BATCH_INTEGRITY_FAILED' then raise; end if; end;
  end loop;
  begin
    update public.qr_product_batches set issued_at=issued_at-interval '1 second' where order_id=oid;
    set local role authenticated;
    perform public.qr_product_labels_get(oid,2,1);
    raise exception 'stale approval accepted';
  exception when insufficient_privilege then if sqlerrm<>'QR_BATCH_APPROVAL_REQUIRED' then raise; end if; end;
  begin
    update public.app_settings set value='false'::jsonb where key='qr_operator_activation_ready';
    set local role authenticated;
    perform public.qr_product_labels_get(oid,2,1);
    raise exception 'held batch printed';
  exception when insufficient_privilege then if sqlerrm<>'QR_ACTIVATION_HELD' then raise; end if; end;
  set constraints all immediate;
  raise exception sqlstate 'ZQ003';
exception when sqlstate 'ZQ003' then null;
end $test$;
