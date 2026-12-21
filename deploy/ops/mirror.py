#!/usr/bin/python3
"""Replicate the scoped test catalog through private Studio MCP; no API secret transfer."""
from phase1mcp import call
import base64,hashlib,json,sys,subprocess,fcntl
from concurrent.futures import ThreadPoolExecutor

def main():
 lock=open(__file__,'rb'); fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 names=['pancake_products','pancake_variations','pancake_purchases','pancake_stock_items','pancake_sync_state']
 src="select jsonb_build_object("+','.join(f"'{t}',(select jsonb_agg(to_jsonb(x) order by id) from public.{t} x)" for t in names)+")::text as val where current_database()='konveksi_local' and exists(select from public.pancake_sync_state where id=1 and last_error is null and last_success_at>now()-interval '180 seconds')"
 raw=call(src)[0]['val']; data=json.loads(raw);state=data[names[-1]][0]
 for t,key in zip(names,['products','variations','purchases','stock_items']):
  if not data[t] or len(data[t])!=state[key+'_synced']:raise RuntimeError('incomplete source')
 if call("select current_database()='postgres' and inet_server_addr()='172.22.0.3'::inet and to_regclass('konveksi_test_import.pos_buffer') is not null and to_regclass('public.sampling_requests') is not null as ok",True)!=[{'ok':True}]:raise RuntimeError('wrong target')
 sig="select "+','.join(f"(select md5(jsonb_agg(to_jsonb(t) order by id)::text) from public.{t} t) as {t}" for t in names[:-1])
 # Compare against the actual snapshot we're about to send, not a second local read.
 live=call(sig,True)[0]
 decoder=json.JSONDecoder();expected={}
 for t in names[:-1]:
  start=raw.index('\"'+t+'\": [')+len(t)+4; _,stop=decoder.raw_decode(raw,start);expected[t]=hashlib.md5(raw[start:stop].encode()).hexdigest()
 if all(live[t]==expected[t] for t in names[:-1]):
  # The source can refresh while the target is read. Preserve the exact source snapshot.
  names=names[-1:]
  key='"pancake_sync_state": '
  start=raw.index(key+'[')+len(key)
  _,stop=decoder.raw_decode(raw,start)
  raw='{'+key+raw[start:stop]+'}'
 b64=base64.b64encode(raw.encode()).decode();parts=[b64[i:i+480000] for i in range(0,len(b64),480000)]
 def send(i):
  call(f"insert into konveksi_test_import.pos_buffer values({i},'{parts[i]}') on conflict(part) do update set body=excluded.body",True)
 with ThreadPoolExecutor(4) as pool:list(pool.map(send,range(len(parts))))
 sql=f"""do $mirror$ declare payload jsonb; begin
 if current_database()<>'postgres' or inet_server_addr() is distinct from '172.22.0.3'::inet then raise exception 'target';end if;
 perform set_config('lock_timeout','2s',true);
 select convert_from(decode(string_agg(body,'' order by part),'base64'),'utf8')::jsonb into payload from konveksi_test_import.pos_buffer where part<{len(parts)};
 if md5(payload::text) is distinct from '{hashlib.md5(raw.encode()).hexdigest()}' then raise exception 'bad snapshot';end if;
 if exists(select from public.pancake_sync_state where last_success_at>(payload->'pancake_sync_state'->0->>'last_success_at')::timestamptz) then raise exception 'newer target';end if;
 """
 for t in names:
  sql+=f"""if exists(select from public.{t} a where not exists(select from jsonb_array_elements(payload->'{t}') x where x->>'id'=a.id::text)) then raise exception 'manual reconciliation needed'; end if;
  insert into public.{t} select * from jsonb_populate_recordset(null::public.{t},payload->'{t}') on conflict(id) do update set """+','.join(f'{k}=excluded.{k}' for k in data[t][0] if k!='id' and k.isidentifier() and k.isascii())+f" where to_jsonb({t}) is distinct from to_jsonb(excluded);\n"
 sql+="truncate konveksi_test_import.pos_buffer; end $mirror$;"
 call(sql,True)
 counts=call('select '+','.join(f'(select count(*) from public.{t}) as {t}' for t in names),True)[0]
 if any(counts[t]!=len(data[t]) for t in names):raise RuntimeError('readback failed')
 print('verified',counts)
if __name__=='__main__':
 try: main()
 except Exception as e:
  print('mirror failed',type(e).__name__,str(e)[:70] if isinstance(e,ValueError) else '',file=sys.stderr);sys.exit(1)
