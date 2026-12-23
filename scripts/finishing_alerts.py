"""Read committed Konveksi reports via private Studio MCP; never write production data."""
import argparse, fcntl, json, os, re, shlex, sqlite3, subprocess, time, uuid
from pathlib import Path

SQL = """WITH f AS (
 SELECT work_order_id, sum(qty_finishing) finished,
 jsonb_agg(jsonb_build_object('id',id,'qty',qty_finishing,'pic',pic_finishing,'date',tgl_import)
 ORDER BY synced_at,id) FILTER (WHERE source IN ('manual','qr') AND qty_finishing>0) reports
 FROM public.finishing_records GROUP BY 1
), s AS (SELECT work_order_id, sum(qty_selesai) sewn FROM public.sewing_records GROUP BY 1)
SELECT current_database() db, count(*) n, coalesce(jsonb_agg(jsonb_build_object(
 'id',w.id,'code',w.work_code,'product',w.product,'brand',w.brand,
 'sewn',coalesce(s.sewn,0),'finished',coalesce(f.finished,0),'reports',coalesce(f.reports,'[]'::jsonb)
 )), '[]'::jsonb) items FROM public.work_orders w
 LEFT JOIN s ON s.work_order_id=w.id LEFT JOIN f ON f.work_order_id=w.id
 WHERE s.work_order_id IS NOT NULL OR f.work_order_id IS NOT NULL"""
PROBE = "const fs=require('fs');fetch('http://127.0.0.1:3000/api/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:fs.readFileSync(0,'utf8')}).then(r=>r.text()).then(console.log)"
DAY = 86400

def snapshot():
    cmd = ['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8','-i',
           str(Path.home()/'.ssh/id_ed25519_tencent'),'ubuntu@100.107.136.114',
           'docker exec -i openship-konveksi-supabase-studio node -e '+shlex.quote(PROBE)]
    body = dict(jsonrpc='2.0',id=1,method='tools/call',params=dict(name='execute_sql',arguments=dict(query=SQL)))
    raw = subprocess.check_output(cmd,input=json.dumps(body),text=True,timeout=35)
    result = json.loads(raw)['result']
    if result.get('isError'): raise RuntimeError('MCP error')
    text = json.loads(result['content'][0]['text'])['result']
    match = re.search(r'^<(untrusted-data-[a-f0-9-]+)>\n(.*?)\n</\1>$',text,re.M|re.S)
    if not match: raise RuntimeError('invalid MCP envelope')
    row, = json.loads(match[2])
    if row['db'] != 'postgres' or row['n'] != len(row['items']): raise RuntimeError('wrong or truncated snapshot')
    return row['items']

def init(db):
    db.executescript("""CREATE TABLE IF NOT EXISTS sent(k TEXT PRIMARY KEY, receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS gap(wo TEXT PRIMARY KEY, since INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY);""")

def clean(x):
    return ' '.join(str(x or '—').split())[:240]

def process(db, rows, now, cfg, send, baseline=False):
    ready = db.execute('SELECT 1 FROM settings').fetchone()
    if bool(ready) == baseline: raise RuntimeError('initialize exactly once before running')
    errors = 0
    def deliver(event, target, message, skip=False):
        nonlocal errors
        key = str(uuid.uuid5(uuid.NAMESPACE_URL, 'konveksi.live/'+json.dumps([event,target])))
        if db.execute('SELECT 1 FROM sent WHERE k=?',(key,)).fetchone(): return
        if skip: receipt = 'baseline'
        else:
            try:
                receipt = send(target,key,message)
                if not receipt: raise RuntimeError('no receipt')
            except Exception as exc:
                print('retry',key,type(exc).__name__); errors += 1; return
            print('delivered',key,receipt)
        with db: db.execute('INSERT INTO sent VALUES (?,?)',(key,receipt))
    active=set()
    for w in rows:
        wo=w['id']
        info=f"Work Code: {clean(w['code'])}\nProduct: {clean(w['product'])}\nBrand: {clean(w['brand'])}"
        for report in w['reports']:
            msg=(f"🔔 FINISHING | PISAH LABEL\n\nHi, {cfg['label_name']}\nLaporan finishing baru tersimpan.\n"
                 f"PIC Finishing: {clean(report['pic'])}\n{info}\nPcs: {report['qty']}\nTanggal: {clean(report['date'])}"
                 "\n\n🚀 NEXT STEP 🚀\nPisahin label produk.")
            deliver(['report',report['id']],cfg['label'],msg,baseline)
        delta=w['sewn']-w['finished']
        if not delta: continue
        active.add(wo)
        with db: db.execute('INSERT OR IGNORE INTO gap VALUES (?,?)',(wo,now))
        since=db.execute('SELECT since FROM gap WHERE wo=?',(wo,)).fetchone()[0]
        age=now-since
        if baseline or age <= 3*DAY: continue
        msg=(f"🔔 FINISHING | NEED CHECK\n\nSelisih terpantau {age//DAY} hari {age%DAY//3600} jam: {abs(delta)} pcs."
             f"\nSelesai jahit: {w['sewn']} pcs\nFinishing: {w['finished']} pcs\n{info}\n\n🚀 NEXT STEP 🚀\nCek finishing.")
        for target in cfg['check']: deliver(['gap',wo,since],target,msg)
    with db:
        db.executemany('DELETE FROM gap WHERE wo=?',[(wo,) for wo, in db.execute('SELECT wo FROM gap').fetchall() if wo not in active])
        if baseline: db.execute("INSERT INTO settings VALUES ('initialized')")
    print('work_orders',len(rows),'reports',sum(len(w['reports']) for w in rows),'gaps',len(active),'errors',errors)
    if errors: raise RuntimeError('Lark delivery pending')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--baseline',action='store_true')
    parser.add_argument('--inspect',action='store_true')
    args=parser.parse_args()
    os.umask(0o077)
    if args.inspect:
        rows=snapshot(); print(len(rows),sum(len(w['reports']) for w in rows),sum(w['sewn']!=w['finished'] for w in rows)); quit()
    from finishing_lark import send
    state=Path.home()/'.local/state/konveksi-finishing'
    lock=(state/'lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    db=sqlite3.connect(state/'alerts.db'); init(db)
    process(db,snapshot(),int(time.time()),json.loads((state/'targets.json').read_text()),send,args.baseline)
