import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { deliveryEvidence, type Shipment } from '@/services/delivery';
import type { ShipmentView } from './model';

const shipmentDate = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' });

const DOCUMENT_STYLES = `
.sj-frame{width:100%;max-width:210mm;margin-inline:auto;container-type:inline-size}
.sj-paper{box-sizing:border-box;width:100%;min-height:calc(100cqw * 1.4142857);padding:12mm;
  background:#fff;color:#000;box-shadow:0 2px 5px #102b2410,0 9px 26px #102b2410;
  font:16px/1.3 Arial,"Liberation Sans",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.sj-paper *{box-sizing:border-box}
.sj-title,.sj-sign{display:flex;justify-content:space-between;gap:8px}
.sj-title{align-items:baseline;border-bottom:1px solid #888;padding-bottom:.5em}
.sj-title h1{font-family:inherit;font-size:1.8em;line-height:inherit;font-weight:700;letter-spacing:.025em;margin:0}
.sj-info{display:grid;grid-template-columns:1.1fr 1fr;gap:1em;margin:1em 0}
.sj-info span,.sj-info strong{display:block}
.sj-info strong{font-size:1.06em;margin:.16em 0;font-weight:700}
.sj-ref strong{margin-bottom:.7em}
.sj-address{white-space:pre-line}
.sj-greeting{margin:1.2em 0 .7em}
.sj-items{width:100%;border-collapse:collapse;table-layout:fixed;font:inherit}
.sj-items col:first-child{width:9%}
.sj-items col:nth-child(3){width:14%}
.sj-items col:last-child{width:16%}
.sj-items th,.sj-items td{padding:.21em .45em;text-align:center;border-bottom:1px solid #888}
.sj-items th{border-block:1px solid #888;padding-block:.35em;font-weight:700}
.sj-items th:nth-child(2),.sj-items tbody td:nth-child(2){text-align:left}
.sj-items tfoot td{font-weight:700;border-top:1px solid #888;border-bottom:0;padding-block:.4em}
.sj-items tfoot td:first-child{text-align:right}
.sj-sign{align-items:center;margin:2em 3% .5em;text-align:center}
.sj-sign > div{width:37%}
.sj-sign-name{display:flex;align-items:baseline;gap:.4em;margin-top:4.5em}
.sj-dotted{flex:1;border-bottom:1px dotted #555}
@container (max-width:775px){
  .sj-paper{min-height:0;padding:5%;font-size:clamp(12px,2.05cqw,16px)}
}
@container (max-width:580px){
  .sj-paper{padding:5% 3.5%;font-size:12px}
  .sj-title{flex-wrap:wrap}
  .sj-title h1{font-size:1.35em}
  .sj-info{grid-template-columns:1fr;gap:.6em}
  .sj-info strong,.sj-ref span{display:inline}
  .sj-ref strong:first-of-type::after{content:'';display:block;height:3px}
  .sj-items th,.sj-items td{padding:.3em .16em}
  .sj-items col:last-child{width:18%}
  .sj-items col:nth-child(3){width:12%}
  .sj-sign > div{width:45%}
}
@media print{
  @page{size:A4 portrait;margin:0}
  html:has([data-delivery-print]),body:has([data-delivery-print]){height:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;overflow:visible !important;background:#fff !important}
  body:has(> [data-delivery-print]) > :not([data-delivery-print]){display:none !important}
  [data-delivery-print]{display:block !important;position:static !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#000 !important}
  [data-delivery-print] .sj-frame{width:auto !important;max-width:none !important;margin:0 !important;container-type:normal !important}
  [data-delivery-print] .sj-paper{width:auto !important;min-height:0 !important;margin:0 !important;padding:12mm !important;box-decoration-break:clone;-webkit-box-decoration-break:clone;border:0 !important;box-shadow:none !important;font-size:12pt !important}
  [data-delivery-print] .sj-head{break-inside:avoid;break-after:avoid;page-break-inside:avoid;page-break-after:avoid}
  [data-delivery-print] .sj-items{break-inside:auto;page-break-inside:auto}
  [data-delivery-print] .sj-items thead{display:table-header-group}
  [data-delivery-print] .sj-items tfoot{display:table-row-group;break-before:avoid;break-after:avoid}
  [data-delivery-print] .sj-items tr{break-inside:avoid;page-break-inside:avoid}
  [data-delivery-print] .sj-sign{break-inside:avoid;page-break-inside:avoid}
}
`;

function itemName(line: ShipmentView['lines'][number]) {
  const variant = [line.color, line.size].filter(Boolean).join(' / ');
  return variant ? `${line.product} (${variant})` : line.product;
}

export function DeliveryDocument({ shipment: s }: { shipment: ShipmentView }) {
  const codes = [...new Set(s.lines.map(line => line.code).filter(Boolean))];
  const total = s.lines.reduce((sum, line) => sum + line.qty, 0);
  return <div className="sj-frame">
    <style>{DOCUMENT_STYLES}</style>
    <article className="sj-paper" aria-label={`Surat Jalan ${s.number}`}>
      <header className="sj-head">
        <div className="sj-title">
          <h1>SURAT JALAN</h1>
          <time className="sj-date" dateTime={s.date}>{shipmentDate.format(new Date(s.date))}</time>
        </div>
        <div className="sj-info">
          <div>
            Kepada Yth : <strong>{s.client}</strong>
            <span className="sj-address">{s.address}</span>
          </div>
          <div className="sj-ref">
            No. <strong>{s.number}</strong>
            <span>Kode Produksi Konveksi :</span> <strong>{codes.join(', ')}</strong>
          </div>
        </div>
      </header>

      <p className="sj-greeting">Dengan hormat,<br />Mohon diterima barang tersebut di bawah ini.</p>

      <table className="sj-items">
        <colgroup>
          <col /><col /><col /><col />
        </colgroup>
        <thead>
          <tr><th>No</th><th>Nama Barang</th><th>Qty</th><th>Satuan</th></tr>
        </thead>
        <tbody>
          {s.lines.map((line, index) => <tr key={line.woId}>
            <td>{index + 1}</td>
            <td>{itemName(line)}</td>
            <td>{line.qty}</td>
            <td>Pcs</td>
          </tr>)}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}>Total</td><td>{total}</td><td>Pcs</td></tr>
        </tfoot>
      </table>

      <footer className="sj-sign">
        <div>
          <div>Yang Menerima,</div>
          <div className="sj-sign-name">( <span className="sj-dotted" /> )</div>
        </div>
        <div>
          <div>Yang Menyerahkan,</div>
          <div className="sj-sign-name">( <span className="sj-dotted" /> )</div>
        </div>
      </footer>
    </article>
  </div>;
}

function Evidence({ id, kind }: { id: Shipment['id']; kind: 'photo' | 'signature' }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const title = kind === 'photo' ? 'Foto penerimaan' : 'Tanda tangan penerima';
  useEffect(() => {
    let active = true;
    void deliveryEvidence(id, kind).then(url => { if (active) setSource(url); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [id, kind]);
  return <figure><figcaption className="mb-1 text-xs font-medium">{title}</figcaption>
    {error ? <p role="alert">{error}</p> : source ? <img className="h-auto max-h-[70vh] max-w-full object-contain" src={source} alt={title} onError={() => setError('Bukti tidak dapat ditampilkan.')} /> : 'Memuat…'}
  </figure>;
}

export function ShipmentDetail({ shipment }: { shipment: ShipmentView }) {
  return <div className="grid min-w-0 gap-4">
    <DeliveryDocument shipment={shipment} />
    {shipment.partialView
      ? <p className="text-xs">Surat jalan gabungan. Buka menu Delivery untuk dokumen lengkap dan penerimaan.</p>
      : <>
        {shipment.receivedDate && <div className="grid gap-4 sm:grid-cols-2"><Evidence id={shipment.id} kind="photo" /><Evidence id={shipment.id} kind="signature" /></div>}
        {createPortal(<div data-delivery-print="" className="hidden">
          <DeliveryDocument shipment={shipment} />
        </div>, document.body)}
      </>}
  </div>;
}
