import type { ReactNode } from 'react';
import { ArrowDownWideNarrow, ArrowRight, FileText, Package, Search, Shirt } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatReceiveDate } from '@/services/receiveForm';

export function Modal({ title, close, busy, wide, children }: {
  title: string; close: () => void; busy?: boolean; wide?: boolean; children: ReactNode;
}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent aria-describedby={undefined} showCloseButton={!busy}
      className={`gudang-modal max-h-[94dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-2xl p-4 [overflow-wrap:anywhere] ${wide ? 'sm:max-w-4xl' : 'sm:max-w-[470px]'}`}>
      <DialogHeader className="border-b pr-6 pb-3 text-left"><DialogTitle>{title}</DialogTitle></DialogHeader>
      {children}
    </DialogContent>
  </Dialog>;
}

export function Queue({ inbound, query, search, action, filters, count, children }: {
  inbound?: boolean; query: string; search: (value: string) => void; action?: ReactNode;
  filters?: ReactNode; count: number; children: ReactNode;
}) {
  return <>
    <div className="line toolbar">
      <div className="line"><h1>{inbound ? 'Material masuk' : 'Antrean surat jalan'}</h1>{action}</div>
      <div className="find"><Search /><input type="search" aria-label="Cari" value={query} onChange={e => search(e.target.value)}
        placeholder={`Cari ${inbound ? 'material' : 'SJ'}, produk, client`} /></div>
    </div>
    {filters}
    <div className="line sort"><span>{inbound ? `Riwayat penerimaan (${count})` : `${count} surat jalan`}</span>
      <span className="flex"><ArrowDownWideNarrow />Terbaru dulu</span></div>
    {children}
  </>;
}

export function Row({ name, client, qty, number, date, detail, action, inbound }: {
  name: string; client: string; qty: string; number: string; date: string | null; detail: () => void;
  action?: { label: string; open: () => void }; inbound?: boolean;
}) {
  const Icon = inbound ? Package : Shirt;
  return <article className={inbound ? 'in' : ''}>
    <button className="product" onClick={detail}><Icon className="art" strokeWidth={1.2} />
      <span><span className="name">{name}</span><span className="meta">{client} · <strong>{qty}</strong></span>
        {inbound && <span className="meta mobile">{formatReceiveDate(date)}</span>}</span>
    </button>
    <div className="ref">{number}<span className="meta">{formatReceiveDate(date)}</span></div>
    <div className="actions"><button onClick={detail}><FileText />{inbound ? 'Detail' : 'Detail SJ'}</button>
      {action && <button className="primary" onClick={action.open}>{action.label}<ArrowRight /></button>}
    </div>
  </article>;
}
